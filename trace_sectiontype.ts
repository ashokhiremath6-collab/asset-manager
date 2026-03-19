// Add temp debug to trace section type changes for ICICI account
import * as fs from 'fs';
const source = fs.readFileSync('./server/cas-parser.ts', 'utf8');

// Count occurrences of critical patterns
const mfDematSetCount = (source.match(/sectionType = "mf_demat"/g) || []).length;
const mfDematParseCount = (source.match(/sectionType === "mf_demat"/g) || []).length;
console.log(`sectionType = "mf_demat": ${mfDematSetCount} occurrences`);
console.log(`sectionType === "mf_demat": ${mfDematParseCount} occurrences`);

// Check the Mutual Funds M detection condition
const mfMDetect = source.match(/line\.includes\("Mutual Funds \(M\)"\).*sectionType/g);
console.log('\nMF (M) detection:', mfMDetect);

// Find where ACCOUNT HOLDERS resets sectionType
const accountHoldersReset = source.match(/ACCOUNT\s+HOLDERS.*sectionType/gs);
console.log('Account holders resets:', accountHoldersReset ? 'found' : 'not found');
