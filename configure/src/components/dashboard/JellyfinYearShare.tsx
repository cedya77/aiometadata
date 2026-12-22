// SPDX-License-Identifier: FSL-1.1-ALv2
// Copyright (C) 2026 cedya77 and AIOMetadata contributors, see NOTICE
import { lazy, Suspense, useEffect, useState } from "react";
import { Download, Loader2, Play } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useDashboardArt } from "@/hooks/useDashboardQueries";
import { ShareCardBody } from "./ShareCard";
import { CARD_SIZE_NOTE, shareCardFile, type ShareCard } from "./shareCanvas";
import { SHARE_GLASS_BUTTON as GLASS_BUTTON, SHARE_SOLID_BUTTON as SOLID_BUTTON } from "./titleHelpers";
import { drawShareCard } from "./yearShareCard";
import type { YearModel } from "./yearModel";

const YearStory = lazy(() => import("./JellyfinYearStory"));

export function YearTakeaway({ model, owner }: { model: YearModel; owner: string }) {
  const load = useDashboardArt();
  const [busy, setBusy] = useState(false);
  const [card, setCard] = useState<ShareCard | null>(null);
  const [story, setStory] = useState(false);
  useEffect(() => () => { if (card) URL.revokeObjectURL(card.url); }, [card]);

  const make = async () => {
    setBusy(true);
    try {
      const blob = await drawShareCard(model, owner, load);
      setCard(shareCardFile(blob, `${owner}-${model.year}-year-in-review`));
    } catch {
      toast.error("Could not make the share card");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="px-4 pt-16 sm:px-6 lg:px-12">
      <div className="flex flex-wrap items-center justify-between gap-6 rounded-[28px] p-6 shadow-[inset_0_0_0_1px_rgba(255,255,255,0.1)] sm:p-10" style={{ background: "linear-gradient(120deg, rgba(37,99,235,0.28), rgba(251,191,36,0.12))" }}>
        <div>
          <p className="text-2xl font-extrabold tracking-[-0.03em] sm:text-[32px]">Take your year with you.</p>
          <p className="mt-1.5 text-[15px] text-foreground/75">A share card for anywhere, or the whole year as a story.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={() => void make()} disabled={busy} className={SOLID_BUTTON}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />} Download share card
          </button>
          <button type="button" onClick={() => setStory(true)} className={GLASS_BUTTON}>
            <Play className="size-4" /> Play as a story
          </button>
        </div>
      </div>
      {story && (
        <Suspense fallback={null}>
          <YearStory model={model} owner={owner} onClose={() => setStory(false)} onShare={() => { setStory(false); void make(); }} />
        </Suspense>
      )}
      <Dialog open={!!card} onOpenChange={(open) => { if (!open) setCard(null); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Your {model.year} share card</DialogTitle>
            <DialogDescription>{CARD_SIZE_NOTE}</DialogDescription>
          </DialogHeader>
          <ShareCardBody card={card} alt={`${owner}'s ${model.year} year in review`} shareTitle={`${model.year} year in review`} />
        </DialogContent>
      </Dialog>
    </section>
  );
}
