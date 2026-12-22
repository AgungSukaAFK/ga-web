"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Loader2,
  RotateCcw,
  type LucideIcon,
} from "lucide-react";

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useSidebarGroupVisibility } from "@/lib/sidebar/menu-visibility";
import { moveKey, stepKey } from "@/lib/sidebar/menu-order";
import { setPendingNavUrl, usePendingNavUrl } from "@/lib/sidebar/nav-pending";

type NavItem = {
  label?: string;
  title: string;
  url: string;
  icon?: LucideIcon;
  isActive?: boolean;
  badge?: number;
  items?: {
    title: string;
    url: string;
  }[];
};

type DragState = { from: string; over: string | null };

// Tipe data khusus di dataTransfer: drag grup sidebar vs drag lain (teks,
// file, item di popover) bisa dibedakan saat dragover.
const GROUP_DRAG_TYPE = "application/x-ga-sidebar-group";

/**
 * Pengaturan urutan dari app-sidebar.tsx (lib/sidebar/menu-order.ts).
 * `items` yang diterima NavMain sudah terurut.
 */
export type NavOrdering = {
  onReorderItems: (urls: string[]) => void;
  itemsCustomized: boolean;
  onResetItems: () => void;
  canMoveGroupUp: boolean;
  canMoveGroupDown: boolean;
  onMoveGroup: (dir: -1 | 1) => void;
  groupsCustomized: boolean;
  onResetGroups: () => void;
  /** State drag grup dibagi antar NavMain (dipegang app-sidebar). */
  groupDrag: DragState | null;
  setGroupDrag: (drag: DragState | null) => void;
  groupIndexOf: (label: string) => number;
  onDropGroup: (fromLabel: string) => void;
};

export function NavMain({
  items,
  label = "Menu",
  hideable = true,
  searching = false,
  ordering,
}: {
  label?: string;
  items: NavItem[];
  /**
   * Kalau false, checklist tampil/sembunyi di "Atur" tidak ada & semua item
   * selalu tampil (urutan tetap bisa diatur) - dipakai utk grup "About"
   * yang wajib selalu tampil semua (lihat nav-config.ts).
   */
  hideable?: boolean;
  /**
   * Sedang mode pencarian: `items` sudah disaring & diurutkan oleh
   * app-sidebar.tsx, jadi tampilkan apa adanya (termasuk menu yang
   * disembunyikan lewat "Atur") & sembunyikan tombol "Atur" + drag grup.
   */
  searching?: boolean;
  ordering?: NavOrdering;
}) {
  const pathname = usePathname();
  const pendingUrl = usePendingNavUrl();
  const { isMobile, setOpenMobile } = useSidebar();
  const { hiddenUrls, toggleUrl } = useSidebarGroupVisibility(label);
  // Popover Radix baru dirender setelah mount: id aria-controls dari useId
  // bisa beda antara SSR & klien (hydration mismatch), jadi sebelum mount
  // cukup tampilkan tombol biasa yang tampilannya sama.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const [itemDrag, setItemDrag] = useState<DragState | null>(null);

  const aturButtonClass =
    "group-data-[collapsible=icon]:hidden mr-1 h-6 shrink-0 px-2 text-[11px] font-medium text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground";
  const showAtur = !searching && items.length > 0;
  const visibleItems =
    hideable && !searching
      ? items.filter((item) => !hiddenUrls.includes(item.url))
      : items;
  const urls = items.map((item) => item.url);

  // ---- Drag grup (pegang label grup, jatuhkan di grup lain) ----
  const canDragGroup = !searching && !!ordering;
  const groupDrag = ordering?.groupDrag ?? null;
  const groupDropSide =
    ordering && groupDrag && groupDrag.over === label && groupDrag.from !== label
      ? ordering.groupIndexOf(groupDrag.from) < ordering.groupIndexOf(label)
        ? "bottom"
        : "top"
      : null;

  return (
    <SidebarGroup
      className={cn(
        groupDrag?.from === label && "opacity-40",
        groupDropSide &&
          "before:absolute before:inset-x-2 before:h-0.5 before:rounded-full before:bg-primary",
        groupDropSide === "top" && "before:top-0",
        groupDropSide === "bottom" && "before:bottom-0",
      )}
      onDragOver={
        canDragGroup
          ? (e) => {
              if (!groupDrag || !e.dataTransfer.types.includes(GROUP_DRAG_TYPE))
                return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (groupDrag.over !== label)
                ordering?.setGroupDrag({ ...groupDrag, over: label });
            }
          : undefined
      }
      onDrop={
        canDragGroup
          ? (e) => {
              if (!groupDrag || !e.dataTransfer.types.includes(GROUP_DRAG_TYPE))
                return;
              e.preventDefault();
              ordering?.onDropGroup(groupDrag.from);
              ordering?.setGroupDrag(null);
            }
          : undefined
      }
    >
      <div className="group/label flex items-center justify-between">
        <SidebarGroupLabel
          draggable={canDragGroup}
          title={canDragGroup ? "Geser untuk memindahkan grup" : undefined}
          className={cn(
            "grow gap-1",
            canDragGroup && "cursor-grab active:cursor-grabbing",
          )}
          onDragStart={
            canDragGroup
              ? (e) => {
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData(GROUP_DRAG_TYPE, label);
                  // Firefox baru mulai drag kalau ada data teks.
                  e.dataTransfer.setData("text/plain", label);
                  ordering?.setGroupDrag({ from: label, over: null });
                }
              : undefined
          }
          onDragEnd={canDragGroup ? () => ordering?.setGroupDrag(null) : undefined}
        >
          {label}
          {canDragGroup && (
            <GripVertical className="!size-3.5 opacity-0 transition-opacity group-hover/label:opacity-60" />
          )}
        </SidebarGroupLabel>
        {showAtur && !mounted && (
          <Button variant="ghost" size="sm" className={aturButtonClass}>
            Atur
          </Button>
        )}
        {showAtur && mounted && (
          <Popover onOpenChange={() => setItemDrag(null)}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className={aturButtonClass}
              >
                Atur
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-3">
              <div className="mb-2 space-y-1">
                <p className="text-sm font-medium leading-none">
                  Atur menu {label}
                </p>
                <p className="text-xs text-muted-foreground">
                  {hideable
                    ? "Centang menu yang ingin ditampilkan, geser atau pakai tombol panah untuk mengubah urutan."
                    : "Geser atau pakai tombol panah untuk mengubah urutan."}{" "}
                  Pengaturan ini hanya tersimpan di perangkat ini.
                </p>
              </div>

              {ordering && (
                <div className="mb-2 flex items-center justify-between gap-2 rounded-md bg-muted/60 py-1 pl-2 pr-1 text-xs">
                  <span className="text-muted-foreground">
                    Posisi grup <b className="text-foreground">{label}</b>
                  </span>
                  <div className="flex items-center">
                    <OrderButton
                      dir="up"
                      label={`Naikkan grup ${label}`}
                      disabled={!ordering.canMoveGroupUp}
                      onClick={() => ordering.onMoveGroup(-1)}
                    />
                    <OrderButton
                      dir="down"
                      label={`Turunkan grup ${label}`}
                      disabled={!ordering.canMoveGroupDown}
                      onClick={() => ordering.onMoveGroup(1)}
                    />
                  </div>
                </div>
              )}

              <div className="max-h-72 space-y-0.5 overflow-y-auto pr-1">
                {items.map((item, i) => {
                  const hidden = hideable && hiddenUrls.includes(item.url);
                  const dropSide =
                    itemDrag &&
                    itemDrag.over === item.url &&
                    itemDrag.from !== item.url
                      ? urls.indexOf(itemDrag.from) < i
                        ? "bottom"
                        : "top"
                      : null;
                  const content = (
                    <>
                      {item.icon && (
                        <item.icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      )}
                      <span
                        className={cn(
                          "grow truncate",
                          hidden && "text-muted-foreground",
                        )}
                      >
                        {item.title}
                      </span>
                    </>
                  );
                  return (
                    <div
                      key={item.url}
                      draggable={!!ordering}
                      className={cn(
                        "relative flex items-center gap-1.5 rounded-md py-0.5 pl-0.5 hover:bg-muted/60",
                        itemDrag?.from === item.url && "opacity-40",
                        dropSide &&
                          "before:absolute before:inset-x-0 before:h-0.5 before:rounded-full before:bg-primary",
                        dropSide === "top" && "before:-top-px",
                        dropSide === "bottom" && "before:-bottom-px",
                      )}
                      onDragStart={(e) => {
                        e.stopPropagation();
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", item.title);
                        setItemDrag({ from: item.url, over: null });
                      }}
                      onDragOver={(e) => {
                        if (!itemDrag) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = "move";
                        if (itemDrag.over !== item.url)
                          setItemDrag({ ...itemDrag, over: item.url });
                      }}
                      onDrop={(e) => {
                        if (!itemDrag || !ordering) return;
                        e.preventDefault();
                        e.stopPropagation();
                        if (itemDrag.from !== item.url)
                          ordering.onReorderItems(
                            moveKey(urls, itemDrag.from, item.url),
                          );
                        setItemDrag(null);
                      }}
                      onDragEnd={() => setItemDrag(null)}
                    >
                      {ordering && (
                        <GripVertical
                          className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted-foreground/70 active:cursor-grabbing"
                          aria-hidden
                        />
                      )}
                      {hideable ? (
                        <label className="flex min-w-0 grow cursor-pointer items-center gap-2 py-1 text-sm">
                          <Checkbox
                            checked={!hidden}
                            onCheckedChange={(checked) =>
                              toggleUrl(item.url, checked !== true)
                            }
                          />
                          {content}
                        </label>
                      ) : (
                        <span className="flex min-w-0 grow items-center gap-2 py-1 text-sm">
                          {content}
                        </span>
                      )}
                      {ordering && (
                        <div className="flex shrink-0 items-center">
                          <OrderButton
                            dir="up"
                            label={`Naikkan ${item.title}`}
                            disabled={i === 0}
                            onClick={() =>
                              ordering.onReorderItems(
                                stepKey(urls, item.url, -1),
                              )
                            }
                          />
                          <OrderButton
                            dir="down"
                            label={`Turunkan ${item.title}`}
                            disabled={i === items.length - 1}
                            onClick={() =>
                              ordering.onReorderItems(
                                stepKey(urls, item.url, 1),
                              )
                            }
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {ordering &&
                (ordering.itemsCustomized || ordering.groupsCustomized) && (
                  <div className="mt-2 flex flex-wrap justify-end gap-1 border-t pt-2">
                    {ordering.groupsCustomized && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={ordering.onResetGroups}
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" /> Urutan grup
                        bawaan
                      </Button>
                    )}
                    {ordering.itemsCustomized && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={ordering.onResetItems}
                      >
                        <RotateCcw className="mr-1 h-3.5 w-3.5" /> Urutan menu
                        bawaan
                      </Button>
                    )}
                  </div>
                )}
            </PopoverContent>
          </Popover>
        )}
      </div>
      <SidebarMenu>
        {visibleItems.map((item) => {
          const isPending = pendingUrl === item.url;
          // Selama ada navigasi berjalan, highlight pindah ke menu yang
          // diklik supaya terasa responsif.
          const isActive = pendingUrl ? isPending : item.isActive;
          return (
            <SidebarMenuItem key={item.url}>
              <SidebarMenuButton tooltip={item.title} asChild>
                <Link
                  href={item.url}
                  aria-busy={isPending || undefined}
                  onClick={(e) => {
                    // Buka di tab baru / klik tengah: tidak ada navigasi di
                    // tab ini, jadi jangan tampilkan loading.
                    if (
                      e.defaultPrevented ||
                      e.button !== 0 ||
                      e.metaKey ||
                      e.ctrlKey ||
                      e.shiftKey ||
                      e.altKey
                    )
                      return;
                    if (isMobile) setOpenMobile(false);
                    if (item.url !== pathname) setPendingNavUrl(item.url);
                  }}
                  className={cn(
                    "w-full flex gap-4 items-center rounded-md px-3 py-2 transition-colors hover:bg-accent active:scale-[0.98] active:bg-accent",
                    isActive && "bg-primary/5",
                    isPending && "bg-primary/10",
                  )}
                >
                  {item.icon && (
                    <div className="relative shrink-0 h-4 w-4">
                      {isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin text-primary" />
                      ) : (
                        <item.icon className="h-4 w-4" />
                      )}
                      {!!item.badge && item.badge > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 flex h-4 w-4 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white leading-none">
                          {item.badge > 99 ? "99+" : item.badge}
                        </span>
                      )}
                    </div>
                  )}
                  <span className="grow text-left">{item.title}</span>
                  {!!item.badge && item.badge > 0 && (
                    <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </Link>
              </SidebarMenuButton>
            </SidebarMenuItem>
          );
        })}
      </SidebarMenu>
    </SidebarGroup>
  );
}

function OrderButton({
  dir,
  label,
  disabled,
  onClick,
}: {
  dir: "up" | "down";
  label: string;
  disabled: boolean;
  onClick: () => void;
}) {
  const Icon = dir === "up" ? ChevronUp : ChevronDown;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="h-6 w-6 text-muted-foreground"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      <Icon className="h-3.5 w-3.5" />
    </Button>
  );
}
