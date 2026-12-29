import { CircleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";

export function ErrorNotice({ text, className }: { text: string; className?: string }) {
  return <Alert variant="destructive" className={className}>
    <CircleAlert aria-hidden="true" />
    <AlertDescription className="wrap-anywhere">{text}</AlertDescription>
  </Alert>;
}
