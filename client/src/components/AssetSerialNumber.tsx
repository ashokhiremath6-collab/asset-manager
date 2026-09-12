/** Display order only; never used as a holding identifier. */
export function AssetSerialNumber({ number }: { number: number }) {
  return <span className="mr-2 inline-block min-w-6 shrink-0 text-right font-mono text-xs tabular-nums text-muted-foreground" data-testid="asset-serial-number" aria-label={`Serial number ${number}`}>{number}.</span>;
}