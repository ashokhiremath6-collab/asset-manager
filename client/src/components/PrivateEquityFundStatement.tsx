import { AlternativesFundStatement } from "@/components/AlternativesFundStatement";
import {
  privateEquityStatementBasis,
  privateEquityStatementRow,
} from "@shared/private-equity-fund-statement";

export function PrivateEquityFundStatement({ funds, entities }: { funds: any[]; entities: any[] }) {
  const investments = funds.map((fund) => {
    const entity = entities.find((candidate) => String(candidate.id) === String(fund.entityId));
    return privateEquityStatementRow(fund, entity?.name || (fund.entityId ? "Owner details unavailable" : null));
  });

  return (
    <AlternativesFundStatement
      investments={investments}
      detailBasePath="/private-equity"
      statementDatePrefix="Latest statement"
      basisText={privateEquityStatementBasis}
    />
  );
}
