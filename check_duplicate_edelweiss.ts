// From page 5 ICICI demat (M): INF754K01RS8 4,59,283.641 units @ 12.22 NAV = 56,13,089.09
// From page 6 SOA folio (F): INF754K01RS8 folio 91020562141, 4,89,410.157 units @ 12.2214 NAV = 59,81,277.29
// These are DIFFERENT amounts - same ISIN but separate holdings (demat + SOA)
// CAS expects BOTH to be counted:
const iciciDemat = 56130890.09; // From page 5 ICICI "Mutual Funds (M)"
const soaFolio = 59812772.9;    // From page 6 SOA "Mutual Fund Folios (F)"
console.log(`ICICI demat (M): ₹${iciciDemat.toLocaleString('en-IN')}`);
console.log(`SOA folio (F): ₹${soaFolio.toLocaleString('en-IN')}`);
console.log(`Total for this ISIN: ₹${(iciciDemat + soaFolio).toLocaleString('en-IN')}`);

// Same pattern for Motilal Oswal and UTI
// INF247L01AV1 - appears on page 5 as ICICI demat (34,07,227.62 from page 5?)
// Actually page 5 doesn't have INF247L01AV1 in the ICICI demat section
// It only appears in the SOA folio section on page 6 with folio 91048887915
// Let me check page 5 content
console.log('\nNeed to verify which ISINs appear in BOTH sections');
