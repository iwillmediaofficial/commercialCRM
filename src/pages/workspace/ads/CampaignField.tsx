// "Ad campaign" picker for a new lead link, lead form or import. Shown only
// once the company has campaigns.
import { Field, Select } from "../../../components/ui";
import { useAdCampaigns } from "./adShared";

export default function CampaignField({ workspaceId, value, onChange }: { workspaceId: string; value: string; onChange: (v: string) => void }) {
  const { campaigns } = useAdCampaigns(workspaceId);
  if (!campaigns.some((c) => c.is_active)) return null;
  return (
    <Field label="Ad campaign" hint="Which of your ads brings these leads, for the ad spend report. You can change it later on Ad campaigns › Lead sources.">
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Decide later</option>
        <option value="none">Not from ads</option>
        {campaigns.filter((c) => c.is_active).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </Select>
    </Field>
  );
}
