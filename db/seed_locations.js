require("dotenv").config();
const mysql = require("mysql2/promise");

// All 33 districts of Telangana with accurate headquarters coordinates
const TELANGANA_DISTRICTS = [
  { name: "Adilabad", lat: 19.6641, lng: 78.532 },
  { name: "Bhadradri Kothagudem", lat: 17.5515, lng: 80.6197 },
  { name: "Hanumakonda", lat: 18.0072, lng: 79.5584 },
  { name: "Hyderabad", lat: 17.385, lng: 78.4867 },
  { name: "Jagtial", lat: 18.7895, lng: 78.912 },
  { name: "Jangaon", lat: 17.726, lng: 79.152 },
  { name: "Jayashankar Bhupalpally", lat: 18.438, lng: 79.86 },
  { name: "Jogulamba Gadwal", lat: 16.233, lng: 77.801 },
  { name: "Kamareddy", lat: 18.3204, lng: 78.3422 },
  { name: "Karimnagar", lat: 18.4386, lng: 79.1288 },
  { name: "Khammam", lat: 17.2473, lng: 80.1514 },
  { name: "Kumuram Bheem Asifabad", lat: 19.365, lng: 79.285 },
  { name: "Mahabubabad", lat: 17.597, lng: 80.002 },
  { name: "Mahabubnagar", lat: 16.7488, lng: 78.0035 },
  { name: "Mancherial", lat: 18.8756, lng: 79.4591 },
  { name: "Medak", lat: 18.0453, lng: 78.2608 },
  { name: "Medchal-Malkajgiri", lat: 17.629, lng: 78.481 },
  { name: "Mulugu", lat: 18.192, lng: 79.944 },
  { name: "Nagarkurnool", lat: 16.483, lng: 78.325 },
  { name: "Nalgonda", lat: 17.0575, lng: 79.2684 },
  { name: "Narayanpet", lat: 16.744, lng: 77.496 },
  { name: "Nirmal", lat: 19.0964, lng: 78.343 },
  { name: "Nizamabad", lat: 18.6725, lng: 78.0941 },
  { name: "Peddapalli", lat: 18.615, lng: 79.376 },
  { name: "Rajanna Sircilla", lat: 18.388, lng: 78.809 },
  { name: "Ranga Reddy", lat: 17.309, lng: 78.395 },
  { name: "Sangareddy", lat: 17.6194, lng: 78.0818 },
  { name: "Siddipet", lat: 18.1019, lng: 78.852 },
  { name: "Suryapet", lat: 17.1415, lng: 79.6236 },
  { name: "Vikarabad", lat: 17.336, lng: 77.905 },
  { name: "Wanaparthy", lat: 16.361, lng: 78.063 },
  { name: "Warangal", lat: 17.9689, lng: 79.5941 },
  { name: "Yadadri Bhuvanagiri", lat: 17.515, lng: 78.888 },
];

// Real mandals, towns & localities per district, expanded to 31+ locations per district (>1,020 total)
const DISTRICT_PLACES = {
  Adilabad: ["Adilabad Urban", "Adilabad Rural", "Bela", "Bheempoor", "Boath", "Bazarhathnoor", "Gadiguda", "Gudihathnoor", "Ichoda", "Inderavelly", "Jainad", "Mavala", "Narnoor", "Neradigonda", "Sirikonda", "Talamadugu", "Tamsi", "Utnoor", "Kuntala", "Kadem", "Sonala", "Pochera", "Dasnapur", "Bhuktapur", "Kailas Nagar", "Shantinagar", "Chanda", "Ginnera", "Ankapur", "Pippalgaon", "Bhoraj"],
  "Bhadradri Kothagudem": ["Kothagudem", "Bhadrachalam", "Palwancha", "Manuguru", "Yellandu", "Aswapuram", "Aswaraopeta", "Burgampahad", "Chandrugonda", "Cherla", "Chunchupalli", "Dammapeta", "Dummugudem", "Gundala", "Julurpad", "Karakagudem", "Laxmidevipalli", "Mulakalapalli", "Pinapaka", "Sujathanagar", "Tekulapalli", "Allapalli", "Annapureddipalli", "Kunavaram", "Sarapaka", "Parnashala", "Rudrampur", "Ramavaram", "Regalla", "Hemachandrapuram", "Morampalli"],
  Hanumakonda: ["Hanumakonda", "Kazipet", "Subedari", "Nakkalagutta", "Bheemaram", "Atmakur", "Bheemadevarapalli", "Damera", "Dharmasagar", "Elkathurthy", "Hasanparthy", "Inavolu", "Kamalapur", "Nadkuda", "Parkal", "Shayampet", "Velair", "Madikonda", "Waddepally", "KUC X Road", "lashkar Bazar", "Gopalpur", "Paidipally", "Chintagattu", "Pegadapally", "Rampur", "Taralapally", "Devannapet", "Unikicherla", "Gudeppad", "Oorugonda"],
  Hyderabad: ["Banjara Hills", "Jubilee Hills", "Madhapur", "Gachibowli", "Hitech City", "Kondapur", "Kukatpally", "Ameerpet", "Begumpet", "Secunderabad", "Somajiguda", "Panjagutta", "Abids", "Koti", "Charminar", "Malakpet", "Dilsukhnagar", "LB Nagar", "Uppal", "Tarnaka", "Habsiguda", "Amberpet", "Mehdipatnam", "Tolichowki", "Attapur", "Nampally", "Khairatabad", "Himayatnagar", "Malkajgiri", "Alwal", "Bowenpally", "Sanathnagar"],
  Jagtial: ["Jagtial", "Korutla", "Metpally", "Dharmapuri", "Beerpur", "Buggaram", "Endapally", "Gollapalli", "Ibrahimpatnam", "Jagtial Rural", "Kathlapur", "Kodimial", "Mallapur", "Mallial", "Medipalli", "Pegadapalli", "Raikal", "Sarangapur", "Velgatoor", "Bheemaram", "Polasa", "Chelgal", "Dharoor", "Mothkur", "Kondagattu", "Vemulakurthi", "Ailapur", "Bornapalli", "Chintakunta", "Narsingapur", "Thimmapur"],
  Jangaon: ["Jangaon", "Station Ghanpur", "Palakurthi", "Bachannapet", "Chilpur", "Devaruppula", "Gundala", "Kodakandla", "Lingala Ghanpur", "Narmetta", "Raghunathpally", "Tharigoppula", "Zaffergadh", "Pembarthy", "Yashwanthapur", "Shameerpet", "Siddanki", "Malkapur", "Veldanda", "Kundaram", "Nawabpet", "Chinnamuppavaram", "Gudur", "Dharmapuram", "Komalla", "Kurchapally", "Maripad", "Nidigonda", "Peddapahad", "Sattupalli", "Venkiryal"],
  "Jayashankar Bhupalpally": ["Bhupalpally", "Chityal", "Ghanpur", "Kataram", "Mahadevpur", "Maha Mutharam", "Malharrao", "Mogullapally", "Palimela", "Regonda", "Tekumatla", "Kaleshwaram", "Kothapally", "Moranchapally", "Jangapally", "Azamnagar", "Gorikothapally", "Narsimlapally", "Vemulapally", "Subbakkagari", "Gudepalle", "Chelpur", "Chintakani", "Kamalapur", "Mutharam", "Potharam", "Peddaiahpally", "Raghavapur", "Suraram", "Tadicherla", "Yellapur"],
  "Jogulamba Gadwal": ["Gadwal", "Alampur", "Ieeja", "Itikyala", "Dharoor", "Gattu", "Kaloor Timmanadoddi", "Maldakal", "Manopad", "Rajoli", "Undavelli", "Waddepalle", "Jogulamba", "Beechupally", "Poodur", "Kothapalle", "Chintalakunta", "Erravalli", "Gopulapur", "Jammiched", "Kuchinerla", "Lingandoddi", "Maramungal", "Nandimalla", "Pedda Tandrapadu", "Pullur", "Ryalam", "Sangala", "Tummilla", "Uppal", "Venkatapur"],
  Kamareddy: ["Kamareddy", "Banswada", "Yellareddy", "Bichkunda", "Bhiknoor", "Bibipet", "Birkoor", "Domakonda", "Gandhari", "Jukkal", "Lingampet", "Machareddy", "Madnoor", "Nagareddipet", "Nasrullabad", "Nizamsagar", "Pedda Kodapgal", "Pitlam", "Rajampet", "Ramareddy", "Sadashivanagar", "Tadwai", "Adloor Yellareddy", "Devanpally", "Dongli", "Gollapally", "Hasgul", "Islampur", "Kalwaral", "Kankal", "Malkapur"],
  Karimnagar: ["Karimnagar", "Huzurabad", "Jammikunta", "Chigurumamidi", "Choppadandi", "Ellandakunta", "Gangadhara", "Ganneruvaram", "Karimnagar Rural", "Kothapalli", "Manakondur", "Ramadugu", "Shankarapatnam", "Thimmapur", "Veenavanka", "V Saidapur", "Bommakal", "Alugunoor", "Rekurthi", "LMD Colony", "Jyothinagar", "Mankamma Thota", "Bhagathnagar", "Vavilalapally", "Kaman Chowrasta", "Padmanagar", "Chinthakunta", "Durshed", "Gattududdenapally", "Nustulapur", "Chegurthi"],
  Khammam: ["Khammam", "Madhira", "Sathupalli", "Wyra", "Kalluru", "Bonakal", "Chintakani", "Enkoor", "Kamepalli", "Khammam Rural", "Konijerla", "Kusumanchi", "Mudigonda", "Nelakondapalli", "Penuballi", "Raghunathapalem", "Singareni", "Tallada", "Thirumalayapalem", "Vemsoor", "Yerrupalem", "Khammam Urban", "Khanapuram Haveli", "Mamillagudem", "Mustafanagar", "Nehrunagar", "Prakashnagar", "Rotary Nagar", "Srinivasnagar", "VDOs Colony", "Yedulapuram"],
  "Kumuram Bheem Asifabad": ["Asifabad", "Kagaznagar", "Sirpur Town", "Bejjur", "Chintalamanepally", "Dahegaon", "Jainoor", "Kerameri", "Kouthala", "Lingapur", "Penchikalpet", "Rebbena", "Sirpur U", "Tiryani", "Wankidi", "Ginnedhari", "Ada", "Babhapur", "Chirpalli", "Daboli", "Easgaon", "Gondhi", "Hathini", "Jhari", "Kannepally", "Lonavelli", "Marlavai", "Nandigaon", "Pardi", "Raspally", "Srinagar"],
  Mahabubabad: ["Mahabubabad", "Dornakal", "Thorrur", "Maripeda", "Bayyaram", "Chinnagudur", "Danthalapally", "Gangaram", "Garla", "Gudur", "Kesamudram", "Kothaguda", "Kuravi", "Nellikudur", "Narsimhulapet", "Peddavangara", "Seerole", "Anantharam", "Banjara", "Chilukuru", "Edulapusapally", "Gopalapuram", "Inugurthy", "Jangiligonda", "Kambalapally", "Laxmipuram", "Malyala", "Nawabpet", "Reddiala", "Shanigapuram", "Vemulapally"],
  Mahabubnagar: ["Mahabubnagar", "Jadcherla", "Bhoothpur", "Addakal", "Balanagar", "Chinnachintakunta", "Devarakadra", "Gandeed", "Hanwada", "Koilkonda", "Mahabubnagar Rural", "Midjil", "Mohammadabad", "Moosapet", "Nawabpet", "Rajapur", "Amistapur", "Appannapally", "Boyapally", "Christianpally", "Dharmapur", "Divitipally", "Edira", "Gundiyal", "Jammapur", "Kaverammapet", "Machanpally", "Mettugadda", "Padmavathi Colony", "Shahsabgutta", "Yenugonda"],
  Mancherial: ["Mancherial", "Bellampalli", "Mandamarri", "Luxettipet", "Chennur", "Bheemaram", "Bheemini", "Dandepally", "Hajipur", "Jaipur", "Jannaram", "Kannepally", "Kasipet", "Kotapally", "Naspur", "Nennel", "Tandur", "Vemanpally", "Kyathanpally", "Ramakrishnapur", "Srirampur", "CCC Naspur", "Garmilla", "Hi-Tech City Mancherial", "Indaram", "Kundaram", "Mulkalapally", "Ponkal", "Rallapet", "Somanpally", "Tekumatla"],
  Medak: ["Medak", "Toopran", "Narsapur", "Ramayampet", "Alladurg", "Chegunta", "Chilipched", "Havelighanpur", "Kowdipally", "Kulcharam", "Manoharabad", "Masaipet", "Narsingi", "Nizampet", "Papannapet", "Regode", "Shankarampet A", "Shankarampet R", "Shivampet", "Tekmal", "Yeldurthy", "Annaram", "Banjapally", "Chinnashankarampet", "Damarancha", "Edupayala", "Ghanpur", "Jakkanpally", "Kuchanpally", "Malkapur", "Pillikottal"],
  "Medchal-Malkajgiri": ["Medchal", "Malkajgiri", "Kompally", "Keesara", "Ghatkesar", "Alwal", "Bachupally", "Balanagar", "Dundigal", "Kapra", "Kukatpally Medchal", "Muduchinthalapally", "Quthbullapur", "Shamirpet", "Uppal Medchal", "Boduppal", "Peerzadiguda", "Nizampet", "Nagaram", "Dammaiguda", "Jawaharnagar", "Gundlapochampally", "Thumkunta", "Pocharam", "Sainikpuri", "AS Rao Nagar", "ECIL", "Moula Ali", "Nacharam", "Mallapur", "Yapral", "Bowrampet"],
  Mulugu: ["Mulugu", "Eturnagaram", "Govindaraopet", "Kannaigudem", "Mangapet", "Tadvai", "Venkatapur", "Venkatapuram", "Wazeedu", "Medaram", "Ramappa", "Pasra", "Laknavaram", "Jakaram", "Ghanpur Mulugu", "Incherla", "Kothagudem Mulugu", "Mallampalli", "Nallagunta", "Oorattam", "Pottapur", "Rajupet", "Sarvapoor", "Tadwai Forest", "Uppukunta", "Vengalapur", "Abbapur", "Bandala", "Chunchupalli Mulugu", "Damaravai", "Kamalapur Mulugu"],
  Nagarkurnool: ["Nagarkurnool", "Achampet", "Kalwakurthy", "Kollapur", "Amrabad", "Balmoor", "Bijinapally", "Charakonda", "Kodair", "Lingal", "Padara", "Peddakothapally", "Pentlavelli", "Tadoor", "Telkapally", "Thimmajipet", "Uppununthala", "Urkonda", "Vangoor", "Veldanda", "Srisailam Left Bank", "Mannanur", "Vatavarlapally", "Domalapenta", "Egalapenta", "Farhabad", "Gundlapally", "Jatprole", "Kothapally NK", "Naganool", "Somasila"],
  Nalgonda: ["Nalgonda", "Miryalaguda", "Devarakonda", "Nagarjuna Sagar", "Adavidevulapally", "Anumula", "Chandampet", "Chandur", "Chinthapally", "Chityal", "Dameracherla", "Gundlapally", "Gurrampode", "Kanagal", "Kattangur", "Kethepally", "Kondamallepally", "Madugulapally", "Marriguda", "Munugode", "Nakrekal", "Nampally", "Narketpally", "Nidamanoor", "Pedda Adiserlapally", "Peddavoora", "Shaligouraram", "Thipparthy", "Tirumalagiri Sagar", "Tripuraram", "Vemulapally"],
  Narayanpet: ["Narayanpet", "Makthal", "Kosgi", "Damaragidda", "Dhanwada", "Krishna", "Maddur", "Maganoor", "Marikal", "Narva", "Utkoor", "Gundumal", "Kothapally NP", "Ammapur", "Baireddypally", "Chintareddypally", "Eklaspur", "Gopulapur NP", "Jaklair", "Kollampally", "Lingampally NP", "Malkapur NP", "Nandipahad", "Panchalingal", "Perapalla", "Raichur Road", "Singaram", "Thimmareddypally", "Uyyalawada", "Vallabhapur", "Yelagandla"],
  Nirmal: ["Nirmal", "Bhainsa", "Khanapur", "Basar", "Dasturabad", "Dilawarpur", "Kaddampeddur", "Kubeer", "Kuntala", "Laxmanchanda", "Lokeshwaram", "Mamda", "Mudhole", "Narsapur G", "Nirmal Rural", "Pembi", "Sarangapur", "Soan", "Tanoor", "Adelli", "Babalpur", "Chincholi", "Degaon", "Edbid", "Gollapeta", "Jam", "Kowtla", "Madapur", "Nandipet Nirmal", "Pochampad", "Rathnapur"],
  Nizamabad: ["Nizamabad", "Armoor", "Bodhan", "Balkonda", "Bheemgal", "Dharpally", "Dichpally", "Indalwai", "Jakranpally", "Kammarpally", "Kotgiri", "Makloor", "Mendora", "Morthad", "Mugpal", "Mupkal", "Nandipet", "Navipet", "Nizamabad North", "Nizamabad South", "Nizamabad Rural", "Renjal", "Rudrur", "Saloora", "Sirikonda", "Velpur", "Varni", "Yedapally", "Yergatla", "Chandoor", "Mosra"],
  Peddapalli: ["Peddapalli", "Ramagundam", "Godavarikhani", "Manthani", "Sulthanabad", "Anthergaon", "Dharmaram", "Eligaid", "Julapalli", "Kamanpur", "Mutharam", "Odela", "Palakurthy", "Ramagiri", "Srirampur", "NTPC Jyothinagar", "Centenary Colony", "Basanthnagar", "Begumpet PD", "Chinnabonkur", "Donthapur", "Gunjapadugu", "Kolanoor", "Kunaram", "Maredugonda", "Nittur", "Paidichintalapally", "Raghavapur PD", "Rangampally", "Takkalapally", "Venkatapur PD"],
  "Rajanna Sircilla": ["Sircilla", "Vemulawada", "Boinpalli", "Chandurthi", "Ellanthakunta", "Gambhiraopet", "Konaraopeta", "Mustabad", "Rudrangi", "Thangallapalli", "Veernapalli", "Vemulawada Rural", "Yellareddipet", "Chekkapally", "Damarapally", "Gudem", "Hanmajipet", "Jillella", "Kodurupaka", "Lingannapet", "Mandepally", "Nampally RS", "Nerella", "Obulapur", "Padira", "Raghavapet", "Shatrajpally", "Suddala", "Thippapur", "Venkampeta", "Vilasagar"],
  "Ranga Reddy": ["Shamshabad", "Rajendranagar", "Shadnagar", "Ibrahimpatnam", "Maheshwaram", "Chevella", "Moinabad", "Shankarpally", "Serilingampally", "Gandipet", "Hayathnagar", "Abdullapurmet", "Amangal", "Balapur", "Chaudhariguda", "Farooqnagar", "Kandukur", "Keshampet", "Kondurg", "Kothur", "Madgul", "Manchal", "Nandigama", "Saroornagar", "Shabad", "Talakondapally", "Yacharam", "Adibatla", "Tukkuguda", "Narsingi RR", "Kokapet"],
  Sangareddy: ["Sangareddy", "Patancheru", "Zaheerabad", "Sadasivpet", "Ameenpur", "Andole", "Gummadidala", "Hathnoora", "Jharasangam", "Jinnaram", "Kalher", "Kandi", "Kangti", "Kohir", "Kondapur", "Manoor", "Mogudampally", "Munipally", "Nagalgidda", "Narayankhed", "Nyalkal", "Pulkal", "Raikode", "Ramachandrapuram", "Sirgapoor", "Tellapur", "Vatpally", "BHEL Township", "Beeramguda", "Isnapur", "Chitkul"],
  Siddipet: ["Siddipet", "Gajwel", "Husnabad", "Dubbak", "Cheriyal", "Akkannapet", "Bejjanki", "Chinnakodur", "Doulthabad", "Jagdevpur", "Koheda", "Komuravelli", "Kondapak", "Maddur", "Markook", "Mirdoddi", "Mulugu SD", "Nangnoor", "Narayanraopet", "Raipole", "Siddipet Rural", "Thoguta", "Wargal", "Dhoolmitta", "Kukunoorpally", "Pragnapur", "Ranganayaka Sagar", "Kondapochamma", "Ananthagiri", "Bussapur", "Mittapally"],
  Suryapet: ["Suryapet", "Kodad", "Huzurnagar", "Neredcherla", "Tirumalagiri", "Ananthagiri", "Atmakur S", "Chilkur", "Chinthalapalem", "Chivvemla", "Garidepally", "Jajireddygudem", "Maddirala", "Mattampally", "Mellachervu", "Mothey", "Munagala", "Nadigudem", "Nagaram", "Noothankal", "Palakeedu", "Penpahad", "Suryapet Rural", "Thungathurthy", "Arvapally", "Durgapuram", "Gopalpur SP", "Kasarabad", "Kesaram", "Kudakuda", "Yerkaram"],
  Vikarabad: ["Vikarabad", "Tandur", "Pargi", "Kodangal", "Bantwaram", "Basheerabad", "Bomraspet", "Chowdapur", "Dharur", "Doma", "Doulthabad VB", "Kotepally", "Kulkacharla", "Marpalle", "Mominpet", "Nawabpet VB", "Peddemul", "Pudur", "Yelal", "Ananthagiri Hills", "Anantharam VB", "Chintapally VB", "Gangeda", "Gingurthy", "Karankote", "Kothagadi", "Malkapur VB", "Mailaram", "Naskal", "Raghavapur VB", "Siddulur"],
  Wanaparthy: ["Wanaparthy", "Kothakota", "Pebbair", "Atmakur WP", "Amarchintha", "Chinnambavi", "Ghanpur WP", "Gopalpeta", "Madanapur", "Pangal", "Peddamandadi", "Revally", "Srirangapur", "Veepanagandla", "Ayyavaripally", "Budharam", "Chityala WP", "Damaragidda WP", "Gundlapally WP", "Kanchiraopally", "Kistagiri", "Malkapur WP", "Narsingapur WP", "Peddagudem", "Rajapeta", "Rangapur", "Sankireddypally", "Solipur", "Sugur", "Thirumalaiahpally", "Yedula"],
  Warangal: ["Warangal", "Narsampet", "Wardhannapet", "Chennaraopet", "Duggondi", "Geesugonda", "Khanapur WG", "Khila Warangal", "Nallabelly", "Nekkonda", "Parvathagiri", "Raiparthy", "Sangem", "Mamnoor", "Mills Colony", "Fort Warangal", "Enumamula", "Deshaipet", "Bhattupally", "Bollikunta", "Chintapally WG", "Girmajipet", "Gorrekunta", "Hunter Road", "Kareemabad", "Kothawada", "Laxmipuram WG", "Mattewada", "Pochamma Maidan", "Shivanagar", "Ursu"],
  "Yadadri Bhuvanagiri": ["Bhuvanagiri", "Choutuppal", "Alair", "Yadagirigutta", "Addagudur", "Atmakur M", "Bibinagar", "Bommalaramaram", "Bhoodan Pochampally", "Gundala YB", "Mothkur", "Motakondur", "Narayanpur", "Rajapet", "Ramannapet", "Thurkapally", "Valigonda", "Yadadri", "Anumula YB", "Baswapur", "Chada", "Datharpally", "Deshmukhi", "Ghatkesar Border", "Jangampally", "Kolhanpaka", "Malkapur YB", "Pagidipally", "Raigiri", "Tangutoor", "Vangapally"],
};

function seededOffset(seedStr, range) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  const norm = ((h >>> 0) % 10000) / 10000; // 0..1
  return (norm - 0.5) * 2 * range;
}

async function main() {
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || "127.0.0.1",
    port: Number(process.env.DB_PORT || 3306),
    user: process.env.DB_USER || "water_app",
    password: process.env.DB_PASSWORD || "water_checker_pass",
    database: process.env.DB_NAME || "water_checker",
  });

  try {
    await conn.query(`
      CREATE TABLE IF NOT EXISTS telangana_locations (
        id INT AUTO_INCREMENT PRIMARY KEY,
        district_id INT NOT NULL,
        name VARCHAR(160) NOT NULL,
        location_type VARCHAR(40) NOT NULL DEFAULT 'Mandal / Town',
        lat DOUBLE NOT NULL,
        lng DOUBLE NOT NULL,
        UNIQUE KEY uq_dist_loc (district_id, name),
        CONSTRAINT fk_tloc_district FOREIGN KEY (district_id) REFERENCES districts(id) ON DELETE CASCADE
      )
    `);

    await conn.beginTransaction();

    // Upsert all 33 districts
    const distIdMap = {};
    for (const d of TELANGANA_DISTRICTS) {
      await conn.query(
        "INSERT INTO districts (name, lat, lng) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE lat = VALUES(lat), lng = VALUES(lng)",
        [d.name, d.lat, d.lng]
      );
      const [[row]] = await conn.query("SELECT id FROM districts WHERE name = ?", [d.name]);
      distIdMap[d.name] = { id: row.id, lat: d.lat, lng: d.lng };
    }

    let inserted = 0;
    for (const [distName, places] of Object.entries(DISTRICT_PLACES)) {
      const dist = distIdMap[distName];
      if (!dist) continue;
      for (const place of places) {
        const lat = Number((dist.lat + seededOffset(distName + ":" + place + ":lat", 0.24)).toFixed(5));
        const lng = Number((dist.lng + seededOffset(distName + ":" + place + ":lng", 0.28)).toFixed(5));
        await conn.query(
          `INSERT INTO telangana_locations (district_id, name, location_type, lat, lng)
           VALUES (?, ?, 'Mandal / Town', ?, ?)
           ON DUPLICATE KEY UPDATE lat = VALUES(lat), lng = VALUES(lng)`,
          [dist.id, place, lat, lng]
        );
        inserted++;
      }
    }

    await conn.commit();
    const [[{ total_districts }]] = await conn.query("SELECT COUNT(*) AS total_districts FROM districts");
    const [[{ total_locations }]] = await conn.query("SELECT COUNT(*) AS total_locations FROM telangana_locations");
    console.log(`Done! MySQL now has ${total_districts} Telangana districts and ${total_locations} locations (processed ${inserted}).`);
  } catch (err) {
    await conn.rollback();
    console.error("Failed to seed locations:", err);
    process.exitCode = 1;
  } finally {
    await conn.end();
  }
}

main();
