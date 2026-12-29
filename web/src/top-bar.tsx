import type { ReactNode } from "react";
import { messages } from "../../shared/i18n";
import { LogOut } from "lucide-react";
import { DropdownMenu } from "radix-ui";
import { Button } from "@/components/ui/button";
import { Flow } from "@/design-system/flow";

export function TopBar({ children }: { children: ReactNode }) {
  return <Flow asChild direction="row" align="center" justify="between" className="topbar">
    <header>
      {children}
    </header>
  </Flow>;
}

export function AccountMenu({ name, disabled, onSignOut }: {
  name: string;
  disabled?: boolean;
  onSignOut(): void;
}) {
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <Button variant="ghost" layout="icon" className="account-avatar"
        aria-label={`Menu account di ${name}`} title={name} aria-haspopup="menu">
        <span aria-hidden="true">{accountInitials(name)}</span>
      </Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Portal>
      <DropdownMenu.Content className="account-menu" align="end" side="bottom" sideOffset={4} collisionPadding={8}>
        <DropdownMenu.Item className="account-menu-item" disabled={disabled} onSelect={onSignOut}>
          <LogOut aria-hidden="true" />
          {messages.ui.signOut}
        </DropdownMenu.Item>
      </DropdownMenu.Content>
    </DropdownMenu.Portal>
  </DropdownMenu.Root>;
}

function accountInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0] ?? "?";
  const last = parts.length > 1 ? parts.at(-1)! : first;
  return `${Array.from(first)[0]}${Array.from(last)[0]}`.toLocaleUpperCase("it");
}
