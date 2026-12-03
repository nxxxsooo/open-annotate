import { useSettings } from "@getpaseo/plugin/client";
import { SettingsAction, SettingsCard, SettingsRow, SettingsSection, SettingsSelect } from "@getpaseo/plugin/client/ui";
import { reviewSettings, type ReviewPlacement } from "../shared/settings.ts";

export function ReviewSettings() {
  const settings = useSettings(reviewSettings);
  return (
    <SettingsSection title="Review">
      <SettingsCard>
        {settings.status === "ready" ? (
          <SettingsSelect
            label="Reviewer placement"
            hint={"Split: Opens to the right of the conversation.\nCover: Opens in the conversation pane."}
            value={settings.values.placement}
            options={[{ label: "Split", value: "split" }, { label: "Cover", value: "cover" }]}
            disabled={settings.saving}
            error={settings.saveError}
            onValueChange={(placement: ReviewPlacement) => {
              void settings.save({ placement }, settings.revision);
            }}
          />
        ) : settings.status === "loading" ? (
          <SettingsRow label="Reviewer placement" hint="Loading…" />
        ) : settings.status === "invalid" ? (
          <SettingsAction
            label="Reviewer placement"
            error={settings.saveError ?? settings.error}
            actionLabel="Reset"
            disabled={settings.saving}
            onPress={() => { void settings.reset(); }}
          />
        ) : (
          <SettingsAction
            label="Reviewer placement"
            error={settings.error}
            actionLabel="Retry"
            onPress={() => { void settings.reload(); }}
          />
        )}
      </SettingsCard>
    </SettingsSection>
  );
}
