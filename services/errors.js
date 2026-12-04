class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const body = (code, message, details) => ({ success: false, error: { code, message, ...(details ? { details } : {}) } });

module.exports = { ApiError, body };
