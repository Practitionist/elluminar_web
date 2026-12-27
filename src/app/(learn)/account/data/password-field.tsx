import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function PasswordField({ id }: { id: string }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>Your password, to make sure it is you</Label>
      <Input id={id} name="password" type="password" required autoComplete="current-password" />
    </div>
  );
}

export const passwordOf = (form: HTMLFormElement) => String(new FormData(form).get("password") ?? "") || undefined;
