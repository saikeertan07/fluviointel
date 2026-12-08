const config = require("./config");
const { ApiError } = require("./errors");

const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

/**
 * Validate one sample request body.
 * `features` is the feature list from the ML service's model-info (single source of truth for names, order, required flags, training ranges).
 * Returns { values, warnings, sampleId, context, standard } or throws ApiError(422 / 400).
 */
function validateSample(input, features) {
  if (!isObj(input)) throw new ApiError(400, "INVALID_BODY", "Request body must be a JSON object.");
  if (!isObj(input.measurements)) throw new ApiError(400, "INVALID_BODY", "Body must contain a 'measurements' object, e.g. {\"measurements\": {\"pH\": 7.2, ...}}.");

  const normFeatures = (features || []).map((f) =>
    typeof f === "string" ? { name: f, required: false, training_range: null } : f
  );

  const byLower = new Map();
  for (const f of normFeatures) {
    byLower.set(f.name.toLowerCase(), f.name);
  }
  for (const [alias, canon] of Object.entries(config.aliases)) byLower.set(alias, canon);

  const errors = [], warnings = [], values = {};
  const aliasUsed = [];

  for (const [key, raw] of Object.entries(input.measurements)) {
    const canon = byLower.get(key.toLowerCase());
    if (!canon) {
      errors.push({ field: key, code: "UNKNOWN_FIELD", message: `Unknown measurement '${key}'. Accepted: ${normFeatures.map((f) => f.name).join(", ")}.` });
      continue;
    }
    if (canon !== key) aliasUsed.push(`${key} -> ${canon}`);
    if (canon in values) {
      errors.push({ field: key, code: "DUPLICATE_FIELD", message: `'${canon}' was supplied more than once (including via aliases).` });
      continue;
    }
    values[canon] = raw;
  }

  const clean = {};
  for (const f of normFeatures) {
    const raw = values[f.name];
    if (raw === undefined || raw === null) {
      if (f.required) errors.push({ field: f.name, code: "MISSING_REQUIRED", message: `'${f.name}' is required.` });
      continue; // optional + absent -> missing (imputed inside the model pipeline and reported)
    }
    if (typeof raw !== "number" || !Number.isFinite(raw)) {
      errors.push({ field: f.name, code: "NOT_A_NUMBER", message: `'${f.name}' must be a finite JSON number (got ${typeof raw === "number" ? raw : JSON.stringify(raw)}).` });
      continue;
    }
    if (raw < 0) {
      errors.push({ field: f.name, code: "NEGATIVE_VALUE", message: `'${f.name}' cannot be negative (got ${raw}).` });
      continue;
    }
    if (f.name === "pH" && raw > 14) {
      errors.push({ field: f.name, code: "OUT_OF_PHYSICAL_RANGE", message: `pH must be between 0 and 14 (got ${raw}).` });
      continue;
    }
    if (Array.isArray(f.training_range)) {
      const [lo, hi] = f.training_range;
      if (f.name !== "pH" && raw > hi * config.sanityCapFactor) {
        errors.push({ field: f.name, code: "IMPLAUSIBLE_VALUE", message: `'${f.name}'=${raw} is more than ${config.sanityCapFactor}x the largest value seen in training (${hi}); check units.` });
        continue;
      }
      if (raw < lo || raw > hi) {
        warnings.push({ field: f.name, code: "OUTSIDE_TRAINING_RANGE", message: `'${f.name}'=${raw} is outside the training range [${lo}, ${hi}]; model outputs are extrapolations and less reliable.` });
      }
    }
    clean[f.name] = raw;
  }

  if (errors.length) throw new ApiError(422, "VALIDATION_ERROR", `${errors.length} invalid measurement(s).`, errors);
  if (aliasUsed.length) warnings.push({ code: "ALIAS_USED", message: `Field aliases mapped (${aliasUsed.join("; ")}). Values are assumed to be in the dataset's units - see GET /api/model-info.` });

  // optional sample_id / context / standard
  let sampleId = null;
  if (input.sample_id !== undefined) {
    if (typeof input.sample_id !== "string" || !/^[\w.\-: ]{1,64}$/.test(input.sample_id))
      throw new ApiError(422, "VALIDATION_ERROR", "sample_id must be a string of 1-64 chars (letters, digits, _ . - : space).", [{ field: "sample_id", code: "INVALID_SAMPLE_ID" }]);
    sampleId = input.sample_id;
  }
  const ctx = input.context === undefined ? {} : input.context;
  if (!isObj(ctx)) throw new ApiError(422, "VALIDATION_ERROR", "'context' must be an object.", [{ field: "context", code: "INVALID_CONTEXT" }]);
  const method = ctx.measurement_method === undefined ? "unknown" : ctx.measurement_method;
  if (!config.measurementMethods.includes(method))
    throw new ApiError(422, "VALIDATION_ERROR", `context.measurement_method must be one of: ${config.measurementMethods.join(", ")}.`, [{ field: "context.measurement_method", code: "INVALID_ENUM" }]);

  const standard = input.standard === undefined ? config.standards.default_profile : input.standard;
  if (typeof standard !== "string" || !config.standards.profiles[standard])
    throw new ApiError(422, "VALIDATION_ERROR", `Unknown standard '${standard}'. Available: ${Object.keys(config.standards.profiles).join(", ")}.`, [{ field: "standard", code: "UNKNOWN_STANDARD" }]);

  return { values: clean, warnings, sampleId, context: { measurement_method: method }, standard };
}

module.exports = { validateSample, isObj };
