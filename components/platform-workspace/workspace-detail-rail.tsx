"use client";



import { useMemo, useState } from "react";

import { ArrowLeft, Heart, Share2, Star } from "lucide-react";

import type { ContextWorkspaceNode, ContextWorkspaceState } from "@/lib/context-workspace";

import { buildNodePreview } from "@/lib/context-workspace/build-node-preview";

import {

  resolveLodgingInventoryForNode,

} from "@/lib/context-workspace/place-brief";

import { WorkspaceRemoteImage } from "@/components/context-workspace/workspace-remote-image";

import { copy } from "@/lib/copy/human-ko";

import { cn } from "@/lib/utils";



export type WorkspaceDetailRailProps = {

  readonly contextEventId: string;

  readonly node: ContextWorkspaceNode;

  readonly workspace: Pick<

    ContextWorkspaceState,

    "nodes" | "relationshipEdges" | "compareIds" | "selectedIds" | "realityDraft"

  >;

  readonly onClose: () => void;

  readonly onStartTransaction: () => void;

  readonly onPrepareReserve?: (nodeId: string) => void;

  readonly onAddToItinerary?: () => void;

  readonly className?: string;

};



type DetailTab = "overview" | "room" | "amenities" | "reviews" | "location";



const DETAIL_TABS: readonly { id: DetailTab; label: string }[] = [

  { id: "overview", label: copy.globe.platformWorkspaceTabOverview },

  { id: "room", label: copy.globe.platformWorkspaceTabRoom },

  { id: "amenities", label: copy.globe.platformWorkspaceTabAmenities },

  { id: "reviews", label: copy.globe.platformWorkspaceTabReviews },

  { id: "location", label: copy.globe.platformWorkspaceTabLocation },

];



function formatRating(rating: number | null | undefined): string | null {

  if (rating == null || !Number.isFinite(rating)) return null;

  const normalized = rating > 10 ? rating / 2 : rating;

  return normalized.toFixed(1);

}



function formatKrw(amount: number | null | undefined): string | null {

  if (amount == null || !Number.isFinite(amount) || amount <= 0) return null;

  return `₩${Math.round(amount).toLocaleString("ko-KR")}`;

}



export function WorkspaceDetailRail({

  contextEventId,

  node,

  workspace,

  onClose,

  onStartTransaction,

  onPrepareReserve,

  onAddToItinerary,

  className,

}: WorkspaceDetailRailProps) {

  const [activeTab, setActiveTab] = useState<DetailTab>("overview");

  const [favorited, setFavorited] = useState(node.bookmarked);



  const preview = useMemo(

    () => buildNodePreview(node, workspace),

    [node, workspace],

  );



  const inventory = useMemo(

    () =>

      resolveLodgingInventoryForNode({

        contextEventId,

        node,

      }),

    [contextEventId, node],

  );



  const rating = formatRating(node.rating);

  const totalLabel = node.amountLabel?.trim() || null;

  const firstOffer = inventory?.roomOffers?.[0];

  const roomLabel =

    firstOffer?.title?.trim() || copy.globe.platformWorkspaceDefaultRoom;

  const nights = workspace.realityDraft?.days?.length

    ? Math.max(1, workspace.realityDraft.days.length - 1)

    : null;

  const stayLabel = workspace.realityDraft?.stayLabelKo?.trim();



  const gallery = useMemo(() => {

    const urls = [

      preview.heroImage,

      ...preview.galleryImages.filter((u) => u !== preview.heroImage),

    ].filter(Boolean) as string[];

    return urls.slice(0, 4);

  }, [preview.galleryImages, preview.heroImage]);



  const priceLines = useMemo(() => {

    const offerTotal =

      firstOffer?.totalPriceKrw ?? inventory?.roomOffers?.[0]?.totalPriceKrw;

    const offerNightly =

      firstOffer?.priceKrw ?? inventory?.priceKrw ?? null;

    if (offerTotal != null && offerNightly != null && offerTotal > offerNightly) {

      return {

        room: formatKrw(offerNightly),

        tax: formatKrw(offerTotal - offerNightly),

        total: formatKrw(offerTotal) ?? totalLabel,

      };

    }

    if (offerTotal != null) {

      return {

        room: null,

        tax: null,

        total: formatKrw(offerTotal) ?? totalLabel,

      };

    }

    return { room: totalLabel, tax: null, total: totalLabel };

  }, [firstOffer, inventory?.priceKrw, totalLabel]);



  return (

    <aside

      className={cn(

        "flex h-full min-h-0 w-[min(360px,32%)] shrink-0 flex-col border-l border-black/[0.06] bg-white",

        className,

      )}

      data-workspace-detail-rail

    >

      <header className="flex shrink-0 items-center gap-2 border-b border-black/[0.04] px-3 py-2.5">

        <button

          type="button"

          className="flex size-8 items-center justify-center rounded-full text-[#4e5968] hover:bg-[#f2f4f6]"

          onClick={onClose}

          aria-label={copy.globe.platformWorkspaceBackToList}

        >

          <ArrowLeft className="size-4" />

        </button>

        <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-[#191f28]">

          {node.title}

        </p>

        <button

          type="button"

          className={cn(

            "flex size-8 items-center justify-center rounded-full hover:bg-[#f2f4f6]",

            favorited ? "text-[#f04452]" : "text-[#4e5968]",

          )}

          aria-label={copy.globe.platformWorkspaceFavoriteAria}

          onClick={() => setFavorited((v) => !v)}

        >

          <Heart className={cn("size-4", favorited && "fill-current")} />

        </button>

        <button

          type="button"

          className="flex size-8 items-center justify-center rounded-full text-[#4e5968] hover:bg-[#f2f4f6]"

          aria-label={copy.globe.platformWorkspaceShareAria}

        >

          <Share2 className="size-4" />

        </button>

      </header>



      <div className="min-h-0 flex-1 overflow-y-auto rimvio-scroll-touch">

        {gallery.length > 0 ? (

          <div className="grid grid-cols-3 gap-0.5 bg-[#f2f4f6]">

            <div className="relative col-span-3 aspect-[16/9] bg-[#f2f4f6]">

              <WorkspaceRemoteImage

                src={gallery[0]!}

                alt=""

                className="h-full w-full object-cover"

              />

            </div>

            {gallery.slice(1, 4).map((url) => (

              <div key={url} className="relative aspect-[4/3] bg-[#f2f4f6]">

                <WorkspaceRemoteImage

                  src={url}

                  alt=""

                  className="h-full w-full object-cover"

                />

              </div>

            ))}

          </div>

        ) : null}



        <div className="space-y-4 px-4 py-4">

          <div>

            <h2 className="text-[17px] font-bold tracking-tight text-[#191f28]">

              {node.title}

            </h2>

            {rating ? (

              <p className="mt-1.5 flex items-center gap-1 text-[13px] font-semibold text-[#191f28]">

                <Star className="size-3.5 fill-[#ffb800] text-[#ffb800]" />

                {rating}

                {node.reviewCount != null && node.reviewCount > 0 ? (

                  <span className="font-normal text-[#8b95a1]">

                    · {node.reviewCount.toLocaleString()}

                    {copy.globe.platformWorkspaceReviewSuffix}

                  </span>

                ) : null}

              </p>

            ) : null}

          </div>



          <div className="flex gap-1 overflow-x-auto [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">

            {DETAIL_TABS.map((tab) => (

              <button

                key={tab.id}

                type="button"

                className={cn(

                  "shrink-0 border-b-2 px-2 pb-2 text-[12px] font-semibold transition-colors",

                  activeTab === tab.id

                    ? "border-[#191f28] text-[#191f28]"

                    : "border-transparent text-[#8b95a1] hover:text-[#4e5968]",

                )}

                onClick={() => setActiveTab(tab.id)}

              >

                {tab.label}

              </button>

            ))}

          </div>



          {activeTab === "overview" || activeTab === "room" ? (

            <div className="space-y-2 rounded-xl bg-[#f7f8fa] p-3">

              <p className="text-[11px] font-semibold text-[#8b95a1]">

                {copy.globe.platformWorkspaceStayConditions}

              </p>

              {stayLabel ? (

                <p className="text-[13px] text-[#191f28]">{stayLabel}</p>

              ) : nights != null ? (

                <p className="text-[13px] text-[#191f28]">

                  {copy.globe.platformWorkspaceStayRange(nights, nights + 1)}

                </p>

              ) : null}

              <p className="text-[13px] text-[#191f28]">{roomLabel}</p>

              {firstOffer?.occupancyLabelKo ? (

                <p className="text-[12px] text-[#4e5968]">

                  {firstOffer.occupancyLabelKo}

                </p>

              ) : null}

            </div>

          ) : null}



          {activeTab === "overview" && (node.summaryKo || preview.whyChosen) ? (

            <p className="text-[13px] leading-relaxed text-[#4e5968]">

              {node.summaryKo || preview.whyChosen}

            </p>

          ) : null}



          {activeTab === "amenities" && preview.amenities.length > 0 ? (

            <ul className="flex flex-wrap gap-1.5">

              {preview.amenities.map((item) => (

                <li

                  key={item}

                  className="rounded-full bg-[#f2f4f6] px-2.5 py-1 text-[11px] text-[#4e5968]"

                >

                  {item}

                </li>

              ))}

            </ul>

          ) : null}



          {activeTab === "reviews" && node.reviewCount ? (

            <p className="text-[13px] text-[#4e5968]">

              {node.reviewCount.toLocaleString()}

              {copy.globe.platformWorkspaceReviewSuffix}

            </p>

          ) : null}



          {activeTab === "location" && inventory?.address ? (

            <p className="text-[13px] text-[#4e5968]">{inventory.address}</p>

          ) : null}

        </div>

      </div>



      <footer className="shrink-0 border-t border-black/[0.06] bg-white p-4">

        <div className="mb-3 space-y-1">

          <p className="text-[11px] font-semibold text-[#8b95a1]">

            {copy.globe.platformWorkspacePriceSummary}

          </p>

          {priceLines.total ? (

            <>

              {priceLines.room && priceLines.room !== priceLines.total ? (

                <div className="flex items-center justify-between text-[13px] text-[#4e5968]">

                  <span>{copy.globe.platformWorkspaceRoomLine(nights ?? 4)}</span>

                  <span>{priceLines.room}</span>

                </div>

              ) : null}

              {priceLines.tax ? (

                <div className="flex items-center justify-between text-[13px] text-[#4e5968]">

                  <span>{copy.globe.platformWorkspaceTaxLine}</span>

                  <span>{priceLines.tax}</span>

                </div>

              ) : null}

              <div className="flex items-center justify-between border-t border-black/[0.06] pt-2 text-[15px] font-bold text-[#191f28]">

                <span>{copy.globe.platformWorkspaceTotalLabel}</span>

                <span>{priceLines.total}</span>

              </div>

            </>

          ) : (

            <p className="text-[13px] text-[#8b95a1]">

              {copy.globe.platformWorkspacePricePending}

            </p>

          )}

        </div>

        <button

          type="button"

          className="w-full rounded-xl bg-[#191f28] py-3 text-[14px] font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-40"

          disabled={!priceLines.total}

          onClick={() => {

            onPrepareReserve?.(node.id);

            onStartTransaction();

          }}

          data-workspace-start-transaction

        >

          {copy.globe.platformWorkspaceGoToPayment}

        </button>

        {onAddToItinerary ? (

          <button

            type="button"

            className="mt-2 w-full py-1.5 text-[12px] font-semibold text-[#3182f6] hover:underline"

            onClick={onAddToItinerary}

          >

            {copy.globe.platformWorkspaceAddToItinerary}

          </button>

        ) : null}

      </footer>

    </aside>

  );

}

