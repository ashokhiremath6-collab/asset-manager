import { read, utils } from 'xlsx';
import { Holding, CANONICAL_ENTITIES } from './types';

export const parseExcelPortfolio = async (file: File): Promise<Holding[]> => {
  const buffer = await file.arrayBuffer();
  const workbook = read(buffer);
  const sheetName = workbook.SheetNames[0];
  const sheet = workbook.Sheets[sheetName];
  
  // Convert to array of arrays for easier processing
  const rawRows: any[][] = utils.sheet_to_json(sheet, { header: 1 });
  
  // 1. Detect Header Row
  const headerKeywords = ['Allocation', 'Quantity', 'Average', 'Cost', 'Purchase', 'Value', 'Un-realized'];
  let headerRowIndex = -1;
  let headers: string[] = [];

  for (let i = 0; i < rawRows.length; i++) {
    const row = rawRows[i];
    const matchCount = row.filter((cell: any) => 
      typeof cell === 'string' && headerKeywords.some(k => cell.includes(k))
    ).length;
    
    if (matchCount >= 3) {
      headerRowIndex = i;
      headers = row as string[];
      break;
    }
  }

  if (headerRowIndex === -1) {
    throw new Error("Could not detect header row. Please check the file format.");
  }

  // 2. Map Column Indices
  const colMap = {
    holdingText: 0, // "Unnamed: 0" or blank usually
    allocation: headers.findIndex(h => h && h.includes('Allocation')),
    quantity: headers.findIndex(h => h && h.includes('Quantity')),
    lotSize: headers.findIndex(h => h && h.includes('Lot size')),
    avgCost: headers.findIndex(h => h && h.includes('Average') && h.includes('Cost')),
    marketPrice: headers.findIndex(h => h && h.startsWith('Market Price on')),
    purchaseValue: headers.findIndex(h => h && h.includes('Purchase') && h.includes('Value')),
    currentValue: headers.findIndex(h => h && h.startsWith('Value') && h.includes('on')),
    unrealizedGainVal: headers.findIndex(h => h && h.includes('Un-realized') && h.includes('INR')),
    unrealizedGainPct: headers.findIndex(h => h && h.includes('Un-realized') && h.includes('%')),
  };

  const holdings: Holding[] = [];
  
  // 3. Parse Rows
  for (let i = headerRowIndex + 1; i < rawRows.length; i++) {
    const row = rawRows[i];
    const qty = row[colMap.quantity];
    
    // Skip if quantity is not numeric or <= 0 (subtotals)
    if (typeof qty !== 'number' || qty <= 0) continue;
    
    const holdingText = row[colMap.holdingText];
    if (!holdingText || typeof holdingText !== 'string') continue;
    
    // 4. Parse Holding Text
    // Regex to find parenthesized group with at least two colons
    // Look for (...) where inside there are at least two : characters
    const entityRegex = /\(([^)]*?:[^)]*?:[^)]*?)\)/g;
    const matches = [...holdingText.matchAll(entityRegex)];
    
    let companyName = holdingText;
    let entityId = 'unknown';
    let needsReview = false;
    let rawEntityBlock = '';
    
    if (matches.length > 0) {
      // Use the last match if multiple, or just the one that matches our criteria
      // The regex ensures it has 2 colons.
      const match = matches[matches.length - 1]; // Assuming the entity block is at the end usually
      rawEntityBlock = match[1]; // content inside parens
      
      // Remove the entity block from company name
      companyName = holdingText.replace(match[0], '').trim();
      
      const parts = rawEntityBlock.split(':');
      if (parts.length >= 3) {
        const entityName = parts[0].trim();
        // Map to canonical entity
        const canonical = CANONICAL_ENTITIES.find(e => 
          e.name.toLowerCase() === entityName.toLowerCase() || 
          entityName.toLowerCase().includes(e.name.toLowerCase())
        );
        
        if (canonical) {
          entityId = canonical.id;
        } else {
          // Check aliases (TODO: Mock aliases for now)
          if (entityName.includes('Cellular')) entityId = 'cellular-trust';
          else if (entityName.includes('Cosmos')) entityId = 'cosmos-family-trust';
          else if (entityName.includes('Ashok')) entityId = 'ashok-hiremath';
          else {
            needsReview = true;
          }
        }
      } else {
        needsReview = true;
      }
    } else {
      needsReview = true;
    }
    
    const holding: Holding = {
      id: `h-${i}`,
      entityId,
      companyName: companyName.replace(/\n/g, ' ').trim(),
      quantity: qty,
      avgCost: typeof row[colMap.avgCost] === 'number' ? row[colMap.avgCost] : 0,
      marketPrice: typeof row[colMap.marketPrice] === 'number' ? row[colMap.marketPrice] : 0,
      currentValue: typeof row[colMap.currentValue] === 'number' ? row[colMap.currentValue] : 0,
      purchaseValue: typeof row[colMap.purchaseValue] === 'number' ? row[colMap.purchaseValue] : 0,
      gainValue: typeof row[colMap.unrealizedGainVal] === 'number' ? row[colMap.unrealizedGainVal] : 0,
      gainPct: typeof row[colMap.unrealizedGainPct] === 'number' ? row[colMap.unrealizedGainPct] * 100 : 0, // Excel often stores % as 0.12
      allocationPct: typeof row[colMap.allocation] === 'number' ? row[colMap.allocation] * 100 : 0,
      needsReview,
      rawHoldingText: holdingText
    };
    
    // Fix percent scaling if it came in as 0-100 instead of 0-1
    if (holding.gainPct < 1 && holding.gainValue && holding.purchaseValue) {
        holding.gainPct = (holding.gainValue / holding.purchaseValue) * 100;
    }

    holdings.push(holding);
  }

  return holdings;
};
