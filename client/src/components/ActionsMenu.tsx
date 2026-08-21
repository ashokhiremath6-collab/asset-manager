import { Fragment, type ReactNode } from "react";
import { MoreVertical, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";

export interface ActionMenuItem {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  destructive?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  testId?: string;
}

interface ActionsMenuProps {
  items: ActionMenuItem[];
  triggerLabel?: string;
  triggerTestId?: string;
  align?: "start" | "center" | "end";
  className?: string;
  contentClassName?: string;
}

/**
 * Shared contextual-actions convention. Destructive actions belong inside this
 * menu rather than appearing as standalone trash buttons.
 */
export function ActionsMenu({
  items,
  triggerLabel = "Actions",
  triggerTestId,
  align = "end",
  className,
  contentClassName,
}: ActionsMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={cn("h-9 w-9 shrink-0", className)}
          aria-label={triggerLabel}
          title={triggerLabel}
          data-testid={triggerTestId}
          onClick={(event) => event.stopPropagation()}
          onPointerDown={(event) => event.stopPropagation()}
        >
          <MoreVertical className="h-4 w-4" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align={align} className={cn("min-w-44", contentClassName)}>
        {items.map((item, index) => (
          <Fragment key={`${item.label}-${index}`}>
            {item.separatorBefore && <DropdownMenuSeparator />}
            <DropdownMenuItem
              disabled={item.disabled}
              onSelect={item.onSelect}
              className={cn(
                item.destructive
                  && "text-destructive focus:bg-destructive/10 focus:text-destructive",
              )}
              data-testid={item.testId}
            >
              {item.icon}
              <span>{item.label}</span>
            </DropdownMenuItem>
          </Fragment>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface DeleteActionMenuProps {
  itemLabel: string;
  onDelete: () => void;
  disabled?: boolean;
  triggerLabel?: string;
  triggerTestId?: string;
  menuItemTestId?: string;
  className?: string;
}

export function DeleteActionMenu({
  itemLabel,
  onDelete,
  disabled,
  triggerLabel,
  triggerTestId,
  menuItemTestId,
  className,
}: DeleteActionMenuProps) {
  return (
    <ActionsMenu
      triggerLabel={triggerLabel || `${itemLabel} actions`}
      triggerTestId={triggerTestId}
      className={className}
      items={[
        {
          label: `Delete ${itemLabel}`,
          onSelect: onDelete,
          destructive: true,
          disabled,
          icon: <Trash2 className="h-4 w-4" />,
          testId: menuItemTestId,
        },
      ]}
    />
  );
}