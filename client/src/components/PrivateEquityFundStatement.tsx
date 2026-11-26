import { AlternativesFundStatement } from "@/components/AlternativesFundStatement";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import {
  privateEquityStatementBasis,
  privateEquityStatementRow,
} from "@shared/private-equity-fund-statement";

export function PrivateEquityFundStatement({ funds, entities }: { funds: any[]; entities: any[] }) {
  const accounting = useQuery<Record<string, any>>({
    queryKey: ["pe-aif-statements"],
    queryFn: async () => (await apiRequest("GET", "/api/pe-aif/statements")).json(),
  });
  const investments = funds.map((fund) => {
    const entity = entities.find((candidate) => String(candidate.id) === String(fund.entityId));
    const row = privateEquityStatementRow(fund, entity?.name || (fund.entityId ? "Owner details unavailable" : null));
    const capital = accounting.data?.[fund.id];
    return capital ? { ...row, statement: { ...row.statement,
      commitment: capital.commitment, called: capital.called, outstanding: capital.outstanding,
      returned: capital.returned, netInvested: capital.netInvested,
      distributions: capital.distributions,
      capitalBasis: `Reviewed opening plus dated capital movements through ${capital.asOfDate}. Register NAV retains its own statement date.`,
      capitalBasisLabel: `Capital through ${capital.asOfDate}`,
      unavailableReasons: capital.unavailableReasons,
    } } : row;
  });

  return (<>
    {accounting.isError && <p role="alert" className="rounded-md border p-3 text-sm text-destructive">Detailed fund accounting could not be loaded. Register figures remain visible. <button className="underline" onClick={() => void accounting.refetch()}>Retry</button></p>}
    <AlternativesFundStatement
      investments={investments}
      detailBasePath="/private-equity"
      statementDatePrefix="Latest statement"
      basisText={privateEquityStatementBasis}
    />
  </>);
}
