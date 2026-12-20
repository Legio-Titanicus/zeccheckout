"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useSession } from "@/lib/session";
import { useAction } from "@/lib/live";
import { Alert, Currency, Submit } from "@/components/ui";
export default function Page() {
  const { admin, merchant: m, reload } = useSession(),
    task = useAction();
  const [cur, set] = useState(m.default_currency),
    [saved, mark] = useState(false);
  return (
    <form
      className="panel pad stack form-width"
      onChange={() => mark(false)}
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        task.run(async () => {
          await api.updateMerchant({
            name: String(fields.get("name")).trim(),
            description: String(fields.get("description")),
            email: String(fields.get("email")).trim(),
            default_currency: cur,
          });
          mark(true);
          reload();
        });
      }}
    >
      <h2>Workspace profile</h2>
      <fieldset className="stack" disabled={!admin || task.busy}>
        <label>
          Workspace name
          <input required maxLength={255} name="name" defaultValue={m.name} />
        </label>
        <label>
          Contact email
          <input
            name="email"
            type="email"
            spellCheck={false}
            defaultValue={m.email}
          />
        </label>
        <label>
          Description
          <textarea
            maxLength={2000}
            name="description"
            defaultValue={m.description}
          />
        </label>
        <Currency value={cur} onChange={set} />
        <p>
          This default applies to new invoices. Existing invoices keep their
          original amounts.
        </p>
      </fieldset>
      <Alert>{task.error}</Alert>
      {saved && <Alert info>Changes saved.</Alert>}
      {admin && <Submit busy={task.busy}>Save changes</Submit>}
    </form>
  );
}
