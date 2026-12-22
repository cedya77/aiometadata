// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { useCallback, useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useCardArt, useNetworkLogo, type JellyfinTitle } from "@/hooks/useDashboardQueries";
import { ShareCardBody } from "./ShareCard";
import { CARD_SIZE_NOTE, shareCardFile, type ShareCard } from "./shareCanvas";
import { PhoneSheet } from "./JellyfinTitleParts";
import { drawTitleCard } from "./titleShareCard";
import { cx } from "./titleHelpers";

function Choice({ on, label, onToggle }: { on: boolean; label: string; onToggle: () => void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onToggle} className={cx("inline-flex h-11 min-w-0 items-center gap-2.5 rounded-full px-4 text-sm font-semibold transition-colors", on ? "bg-[#f1f2f4] text-[#0c0d0f]" : "bg-white/[0.08] text-foreground/75 hover:bg-white/[0.12]")}>
      <span className={cx("flex size-[18px] shrink-0 items-center justify-center rounded-[5px]", on ? "bg-amber-400" : "bg-white/20")}>{on && <Check className="size-3 text-[#0c0d0f]" strokeWidth={3.5} />}</span>
      <span className="truncate">{label}</span>
    </button>
  );
}

/** The share card for a title, drawn from what its details page shows, in a dialog or on a phone a sheet. */
export default function TitleShare({ userUUID, profile, title, owner, phone, onClose }: { userUUID: string; profile: string | null; title: JellyfinTitle; owner: string; phone: boolean; onClose: () => void }) {
  const loadArt = useCardArt();
  // Each choice redraws the card; the art is read once for all of them.
  const read = useMemo(() => new Map<string, Promise<Blob | null>>(), []);
  const load = useCallback((url: string) => {
    let held = read.get(url);
    if (!held) {
      held = loadArt(url);
      read.set(url, held);
    }
    return held;
  }, [read, loadArt]);
  const readLogo = useNetworkLogo(userUUID, profile);
  const network = title.network ?? null;
  const networkLogo = useMemo(() => (network ? readLogo(network) : Promise.resolve(null)), [network, readLogo]);
  const rated = title.rating !== null;
  const [named, setNamed] = useState(true);
  const [withRating, setWithRating] = useState(rated);
  const [card, setCard] = useState<ShareCard | null>(null);
  const [busy, setBusy] = useState(true);

  useEffect(() => {
    let live = true;
    setBusy(true);
    drawTitleCard(title, { owner: named && owner ? owner : null, rating: withRating ? title.rating : null, networkLogo }, load)
      .then((blob) => { if (live) setCard(shareCardFile(blob, title.title)); })
      .catch(() => { if (live) toast.error("Could not make the share card"); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [title, owner, named, withRating, networkLogo, load]);
  useEffect(() => () => { if (card) URL.revokeObjectURL(card.url); }, [card]);

  const heading = `Share ${title.title}`;
  const body = (
    <ShareCardBody card={card} alt={`${title.title} share card`} shareTitle={title.title} busy={busy} full={phone}>
      <div className={cx("flex gap-2", phone ? "[&>*]:flex-1" : "flex-wrap")}>
        {owner && <Choice on={named} label={`${owner} recommends`} onToggle={() => setNamed((on) => !on)} />}
        {rated && <Choice on={withRating} label={`My rating, ${title.rating}/10`} onToggle={() => setWithRating((on) => !on)} />}
      </div>
    </ShareCardBody>
  );

  if (phone) return <PhoneSheet title={heading} onClose={onClose}>{body}</PhoneSheet>;
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-md" overlayClassName="z-[125]">
        <DialogHeader>
          <DialogTitle>{heading}</DialogTitle>
          <DialogDescription>{CARD_SIZE_NOTE}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  );
}
