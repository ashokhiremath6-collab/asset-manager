// Official Nifty Indices constituent snapshot retrieved 2026-09-02 from:
// https://www.niftyindices.com/IndexConstituent/ind_nifty100list.csv
// Format: Company Name|NSE Symbol|ISIN
const NIFTY_100_DATA = `
ABB India Ltd.|ABB|INE117A01022
Adani Energy Solutions Ltd.|ADANIENSOL|INE931S01010
Adani Enterprises Ltd.|ADANIENT|INE423A01024
Adani Green Energy Ltd.|ADANIGREEN|INE364U01010
Adani Ports and Special Economic Zone Ltd.|ADANIPORTS|INE742F01042
Adani Power Ltd.|ADANIPOWER|INE814H01029
Ambuja Cements Ltd.|AMBUJACEM|INE079A01024
Apollo Hospitals Enterprise Ltd.|APOLLOHOSP|INE437A01024
Asian Paints Ltd.|ASIANPAINT|INE021A01026
Avenue Supermarts Ltd.|DMART|INE192R01011
Axis Bank Ltd.|AXISBANK|INE238A01034
Bajaj Auto Ltd.|BAJAJ-AUTO|INE917I01010
Bajaj Finance Ltd.|BAJFINANCE|INE296A01032
Bajaj Finserv Ltd.|BAJAJFINSV|INE918I01026
Bajaj Holdings & Investment Ltd.|BAJAJHLDNG|INE118A01012
Bank of Baroda|BANKBARODA|INE028A01039
Bharat Electronics Ltd.|BEL|INE263A01024
Bharat Petroleum Corporation Ltd.|BPCL|INE029A01011
Bharti Airtel Ltd.|BHARTIARTL|INE397D01024
Bosch Ltd.|BOSCHLTD|INE323A01026
Britannia Industries Ltd.|BRITANNIA|INE216A01030
CG Power and Industrial Solutions Ltd.|CGPOWER|INE067A01029
Canara Bank|CANBK|INE476A01022
Cholamandalam Investment and Finance Company Ltd.|CHOLAFIN|INE121A01024
Cipla Ltd.|CIPLA|INE059A01026
Coal India Ltd.|COALINDIA|INE522F01014
Cummins India Ltd.|CUMMINSIND|INE298A01020
DLF Ltd.|DLF|INE271C01023
Divi's Laboratories Ltd.|DIVISLAB|INE361B01024
Dr. Reddy's Laboratories Ltd.|DRREDDY|INE089A01031
Eicher Motors Ltd.|EICHERMOT|INE066A01021
Eternal Ltd.|ETERNAL|INE758T01015
GAIL (India) Ltd.|GAIL|INE129A01019
Godrej Consumer Products Ltd.|GODREJCP|INE102D01028
Grasim Industries Ltd.|GRASIM|INE047A01021
HCL Technologies Ltd.|HCLTECH|INE860A01027
HDFC Asset Management Company Ltd.|HDFCAMC|INE127D01025
HDFC Bank Ltd.|HDFCBANK|INE040A01034
HDFC Life Insurance Company Ltd.|HDFCLIFE|INE795G01014
Hindalco Industries Ltd.|HINDALCO|INE038A01020
Hindustan Aeronautics Ltd.|HAL|INE066F01020
Hindustan Unilever Ltd.|HINDUNILVR|INE030A01027
Hindustan Zinc Ltd.|HINDZINC|INE267A01025
Hyundai Motor India Ltd.|HYUNDAI|INE0V6F01027
ICICI Bank Ltd.|ICICIBANK|INE090A01021
ITC Ltd.|ITC|INE154A01025
Indian Hotels Co. Ltd.|INDHOTEL|INE053A01029
Indian Oil Corporation Ltd.|IOC|INE242A01010
Indian Railway Finance Corporation Ltd.|IRFC|INE053F01010
Infosys Ltd.|INFY|INE009A01021
InterGlobe Aviation Ltd.|INDIGO|INE646L01027
JSW Steel Ltd.|JSWSTEEL|INE019A01038
Jindal Steel Ltd.|JINDALSTEL|INE749A01030
Jio Financial Services Ltd.|JIOFIN|INE758E01017
Kotak Mahindra Bank Ltd.|KOTAKBANK|INE237A01036
LTM Ltd.|LTM|INE214T01019
Larsen & Toubro Ltd.|LT|INE018A01030
Lodha Developers Ltd.|LODHA|INE670K01029
Mahindra & Mahindra Ltd.|M&M|INE101A01026
Maruti Suzuki India Ltd.|MARUTI|INE585B01010
Max Healthcare Institute Ltd.|MAXHEALTH|INE027H01010
Mazagoan Dock Shipbuilders Ltd.|MAZDOCK|INE249Z01020
Muthoot Finance Ltd.|MUTHOOTFIN|INE414G01012
NTPC Ltd.|NTPC|INE733E01010
Nestle India Ltd.|NESTLEIND|INE239A01024
Oil & Natural Gas Corporation Ltd.|ONGC|INE213A01029
Pidilite Industries Ltd.|PIDILITIND|INE318A01026
Power Finance Corporation Ltd.|PFC|INE134E01011
Power Grid Corporation of India Ltd.|POWERGRID|INE752E01010
Punjab National Bank|PNB|INE160A01022
REC Ltd.|RECLTD|INE020B01018
Reliance Industries Ltd.|RELIANCE|INE002A01018
SBI Life Insurance Company Ltd.|SBILIFE|INE123W01016
Samvardhana Motherson International Ltd.|MOTHERSON|INE775A01035
Shree Cement Ltd.|SHREECEM|INE070A01015
Shriram Finance Ltd.|SHRIRAMFIN|INE721A01047
Siemens Energy India Ltd.|ENRIN|INE1NPP01017
Siemens Ltd.|SIEMENS|INE003A01024
Solar Industries India Ltd.|SOLARINDS|INE343H01029
State Bank of India|SBIN|INE062A01020
Sun Pharmaceutical Industries Ltd.|SUNPHARMA|INE044A01036
TVS Motor Company Ltd.|TVSMOTOR|INE494B01023
Tata Capital Ltd.|TATACAP|INE976I01016
Tata Consultancy Services Ltd.|TCS|INE467B01029
Tata Consumer Products Ltd.|TATACONSUM|INE192A01025
Tata Motors Ltd.|TMCV|INE1TAE01010
Tata Motors Passenger Vehicles Ltd.|TMPV|INE155A01022
Tata Power Co. Ltd.|TATAPOWER|INE245A01021
Tata Steel Ltd.|TATASTEEL|INE081A01020
Tech Mahindra Ltd.|TECHM|INE669C01036
Titan Company Ltd.|TITAN|INE280A01028
Torrent Pharmaceuticals Ltd.|TORNTPHARM|INE685A01028
Trent Ltd.|TRENT|INE849A01020
UltraTech Cement Ltd.|ULTRACEMCO|INE481G01011
Union Bank of India|UNIONBANK|INE692A01016
United Spirits Ltd.|UNITDSPR|INE854D01024
Varun Beverages Ltd.|VBL|INE200M01039
Vedanta Ltd.|VEDL|INE205A01025
Wipro Ltd.|WIPRO|INE075A01022
Zydus Lifesciences Ltd.|ZYDUSLIFE|INE010B01027
`.trim();

export const NIFTY_100_REFERENCES = NIFTY_100_DATA.split("\n").map((line) => {
  const [name, symbol, isin] = line.split("|");
  return {
    ticker: `${symbol}.NS`,
    isin,
    names: [name],
    exchange: "NSE",
    market: "India",
    currency: "INR",
  };
});