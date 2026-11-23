import type { ReactNode } from "react";
import { ChevronDown, FileText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

export function DocumentHistoryDisclosure({
  title, description, open, onOpenChange, children, testId,
}: {
  title: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
  testId?: string;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange} asChild>
      <Card className="border-border/70" data-testid={testId}>
        <CollapsibleTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            aria-label={title}
            className="group h-auto min-h-10 w-full justify-start gap-2.5 whitespace-normal rounded-xl px-4 py-2.5 text-left data-[state=open]:rounded-b-none"
          >
            <FileText aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{title}</span>
              {description && <span className="block text-xs font-normal text-muted-foreground">{description}</span>}
            </span>
            <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-muted-foreground group-data-[state=open]:rotate-180" />
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t border-border/70">{children}</CollapsibleContent>
      </Card>
    </Collapsible>
  );
}
