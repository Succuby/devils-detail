// Country -> ISO code, UN M49 sub-region and continent. Used for the Continent / Sub-region
// search facets and to pin Nominatim lookups to the right country. Shared by main and renderer.
(function (root) {
  const SUB = {
    'Northern Africa': 'Africa', 'Eastern Africa': 'Africa', 'Middle Africa': 'Africa', 'Southern Africa': 'Africa', 'Western Africa': 'Africa',
    'Caribbean': 'Americas', 'Central America': 'Americas', 'South America': 'Americas', 'Northern America': 'Americas',
    'Central Asia': 'Asia', 'Eastern Asia': 'Asia', 'South-eastern Asia': 'Asia', 'Southern Asia': 'Asia', 'Western Asia': 'Asia',
    'Eastern Europe': 'Europe', 'Northern Europe': 'Europe', 'Southern Europe': 'Europe', 'Western Europe': 'Europe',
    'Australia and New Zealand': 'Oceania', 'Melanesia': 'Oceania', 'Micronesia': 'Oceania', 'Polynesia': 'Oceania',
  };
  const S = {
    EE: 'Eastern Europe', NE: 'Northern Europe', SE: 'Southern Europe', WE: 'Western Europe',
    NAf: 'Northern Africa', EAf: 'Eastern Africa', MAf: 'Middle Africa', SAf: 'Southern Africa', WAf: 'Western Africa',
    Car: 'Caribbean', CAm: 'Central America', SAm: 'South America', NAm: 'Northern America',
    CAs: 'Central Asia', EAs: 'Eastern Asia', SEA: 'South-eastern Asia', SAs: 'Southern Asia', WAs: 'Western Asia',
    ANZ: 'Australia and New Zealand', Mel: 'Melanesia', Mic: 'Micronesia', Pol: 'Polynesia',
  };
  // ISO2|Name|sub-region key|aliases (comma separated)
  const RAW = `
AL|Albania|SE
AD|Andorra|SE
AT|Austria|WE|Österreich
BY|Belarus|EE
BE|Belgium|WE|België,Belgique
BA|Bosnia and Herzegovina|SE|Bosnia
BG|Bulgaria|EE
HR|Croatia|SE|Hrvatska
CY|Cyprus|SE
CZ|Czechia|EE|Czech Republic
DK|Denmark|NE|Danmark
EE|Estonia|NE|Eesti
FI|Finland|NE|Suomi
FR|France|WE
DE|Germany|WE|Deutschland
GR|Greece|SE|Hellas
HU|Hungary|EE|Magyarország
IS|Iceland|NE
IE|Ireland|NE|Éire
IT|Italy|SE|Italia
XK|Kosovo|SE
LV|Latvia|NE|Latvija
LI|Liechtenstein|WE
LT|Lithuania|NE|Lietuva
LU|Luxembourg|WE
MT|Malta|SE
MD|Moldova|EE|Republic of Moldova
MC|Monaco|WE
ME|Montenegro|SE
NL|Netherlands|WE|The Netherlands,Holland,Nederland
MK|North Macedonia|SE|Macedonia
NO|Norway|NE|Norge
PL|Poland|EE|Polska
PT|Portugal|SE
RO|Romania|EE|România
RU|Russia|EE|Russian Federation
SM|San Marino|SE
RS|Serbia|SE|Srbija
SK|Slovakia|EE|Slovensko
SI|Slovenia|SE|Slovenija
ES|Spain|SE|España
SE|Sweden|NE|Sverige
CH|Switzerland|WE|Schweiz,Suisse,Svizzera
UA|Ukraine|EE
GB|United Kingdom|NE|UK,Great Britain,England,Scotland,Wales,Northern Ireland
VA|Vatican City|SE|Holy See
DZ|Algeria|NAf
EG|Egypt|NAf
LY|Libya|NAf
MA|Morocco|NAf
SD|Sudan|NAf
TN|Tunisia|NAf
AO|Angola|MAf
CM|Cameroon|MAf
CF|Central African Republic|MAf
TD|Chad|MAf
CG|Congo|MAf|Republic of the Congo
CD|DR Congo|MAf|Democratic Republic of the Congo
GQ|Equatorial Guinea|MAf
GA|Gabon|MAf
BI|Burundi|EAf
DJ|Djibouti|EAf
ER|Eritrea|EAf
ET|Ethiopia|EAf
KE|Kenya|EAf
MG|Madagascar|EAf
MW|Malawi|EAf
MU|Mauritius|EAf
MZ|Mozambique|EAf
RW|Rwanda|EAf
SO|Somalia|EAf
SS|South Sudan|EAf
TZ|Tanzania|EAf
UG|Uganda|EAf
ZM|Zambia|EAf
ZW|Zimbabwe|EAf
BW|Botswana|SAf
LS|Lesotho|SAf
NA|Namibia|SAf
ZA|South Africa|SAf
SZ|Eswatini|SAf|Swaziland
BJ|Benin|WAf
BF|Burkina Faso|WAf
CV|Cabo Verde|WAf|Cape Verde
CI|Côte d'Ivoire|WAf|Ivory Coast
GM|Gambia|WAf
GH|Ghana|WAf
GN|Guinea|WAf
GW|Guinea-Bissau|WAf
LR|Liberia|WAf
ML|Mali|WAf
MR|Mauritania|WAf
NE|Niger|WAf
NG|Nigeria|WAf
SN|Senegal|WAf
SL|Sierra Leone|WAf
TG|Togo|WAf
CU|Cuba|Car
DO|Dominican Republic|Car
HT|Haiti|Car
JM|Jamaica|Car
PR|Puerto Rico|Car
TT|Trinidad and Tobago|Car
BS|Bahamas|Car
BB|Barbados|Car
BZ|Belize|CAm
CR|Costa Rica|CAm
SV|El Salvador|CAm
GT|Guatemala|CAm
HN|Honduras|CAm
MX|Mexico|CAm|México
NI|Nicaragua|CAm
PA|Panama|CAm
AR|Argentina|SAm
BO|Bolivia|SAm
BR|Brazil|SAm|Brasil
CL|Chile|SAm
CO|Colombia|SAm
EC|Ecuador|SAm
GY|Guyana|SAm
PY|Paraguay|SAm
PE|Peru|SAm
SR|Suriname|SAm
UY|Uruguay|SAm
VE|Venezuela|SAm
CA|Canada|NAm
US|United States|NAm|USA,United States of America,US
GL|Greenland|NAm
KZ|Kazakhstan|CAs
KG|Kyrgyzstan|CAs
TJ|Tajikistan|CAs
TM|Turkmenistan|CAs
UZ|Uzbekistan|CAs
CN|China|EAs
HK|Hong Kong|EAs
JP|Japan|EAs
KP|North Korea|EAs
KR|South Korea|EAs|Korea
MN|Mongolia|EAs
TW|Taiwan|EAs
BN|Brunei|SEA
KH|Cambodia|SEA
ID|Indonesia|SEA
LA|Laos|SEA
MY|Malaysia|SEA
MM|Myanmar|SEA
PH|Philippines|SEA
SG|Singapore|SEA
TH|Thailand|SEA
TL|Timor-Leste|SEA
VN|Vietnam|SEA|Viet Nam
AF|Afghanistan|SAs
BD|Bangladesh|SAs
BT|Bhutan|SAs
IN|India|SAs
IR|Iran|SAs
MV|Maldives|SAs
NP|Nepal|SAs
PK|Pakistan|SAs
LK|Sri Lanka|SAs
AM|Armenia|WAs
AZ|Azerbaijan|WAs
BH|Bahrain|WAs
GE|Georgia|WAs
IQ|Iraq|WAs
IL|Israel|WAs
JO|Jordan|WAs
KW|Kuwait|WAs
LB|Lebanon|WAs
OM|Oman|WAs
PS|Palestine|WAs
QA|Qatar|WAs
SA|Saudi Arabia|WAs
SY|Syria|WAs
TR|Türkiye|WAs|Turkey
AE|United Arab Emirates|WAs|UAE
YE|Yemen|WAs
AU|Australia|ANZ
NZ|New Zealand|ANZ
FJ|Fiji|Mel
PG|Papua New Guinea|Mel
SB|Solomon Islands|Mel
VU|Vanuatu|Mel
NC|New Caledonia|Mel
GU|Guam|Mic
KI|Kiribati|Mic
WS|Samoa|Pol
TO|Tonga|Pol
PF|French Polynesia|Pol`;

  S.WA = 'Western Asia';
  const byKey = new Map();
  const list = [];
  for (const line of RAW.trim().split('\n')) {
    const [iso, name, sk, aliases] = line.split('|');
    const sub = S[sk];
    const c = { iso, name, sub, continent: SUB[sub] };
    list.push(c);
    for (const n of [iso, name, ...(aliases ? aliases.split(',') : [])]) byKey.set(norm(n), c);
  }
  function norm(s) { return String(s || '').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''); }
  function lookup(name) { return byKey.get(norm(name)) || null; }

  const api = { lookup, list, SUBREGIONS: SUB, norm };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.Countries = api;
})(typeof window !== 'undefined' ? window : globalThis);
