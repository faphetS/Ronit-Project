import { PhoneTopBar } from "../../app/phone/PhoneTopBar";
import { useCopy } from "../../content/locale";
import { NotFoundError } from "../../data/services";
import { Button } from "../../ui/Button";
import { ScreenFrame } from "../../ui/ScreenFrame";
import { EmptyState, ErrorState } from "../../ui/states";
import { Surface } from "../../ui/Surface";
import {
  LeadAddPhone,
  LeadBodySkeleton,
  LeadContactLinks,
  LeadExtras,
  LeadFacts,
  LeadHeader,
  LeadHeaderSkeleton,
  LeadGroups,
  LeadHistory,
  LeadOptOut,
} from "./LeadDetailParts";
import { useLeadDetail } from "./leads-data";

/**
 * The lead as a pushed phone screen, with the same parts as the desktop panel: header, contact and details on glass,
 * then the next step or last message when there is one, the notes, and the groups.
 */
export function LeadPhoneDetail({ leadId }: { leadId: string }) {
  const { leadsCopy: copy } = useCopy();
  const detail = useLeadDetail(leadId);
  const { lead } = detail;

  let content;
  if (lead)
    content = (
      <>
        <Surface variant="glass" compact className="flex flex-col gap-4">
          <LeadHeader lead={lead} level={1} />
          <LeadContactLinks lead={lead} />
          <LeadAddPhone key={lead.id} lead={lead} surface="glass" />
          <LeadFacts lead={lead} surface="glass" />
          <LeadOptOut lead={lead} surface="glass" />
        </Surface>
        {/* Without a next step or a last message there's nothing to put on this card, and an empty card would show. */}
        {lead.nextStep || lead.lastMessage ? (
          <Surface variant="card" compact>
            <LeadExtras lead={lead} />
          </Surface>
        ) : null}
        <Surface variant="card" compact>
          <LeadHistory lead={lead} level={2} surface="card" />
        </Surface>
        <Surface variant="card" compact>
          <LeadGroups lead={lead} level={2} />
        </Surface>
      </>
    );
  else if (detail.isError)
    content = (
      <Surface variant="glass" compact>
        {detail.error instanceof NotFoundError ? (
          <EmptyState
            message={copy.detail.notFound}
            action={
              <Button to="/leads" variant="outline" size="sm">
                {copy.detail.backToList}
              </Button>
            }
          />
        ) : (
          <ErrorState onRetry={() => void detail.refetch()} />
        )}
      </Surface>
    );
  else
    content = (
      <Surface variant="glass" compact className="flex flex-col gap-4">
        <LeadHeaderSkeleton />
        <LeadBodySkeleton />
      </Surface>
    );

  return (
    <ScreenFrame>
      <PhoneTopBar title={copy.detail.title} />
      {content}
    </ScreenFrame>
  );
}
