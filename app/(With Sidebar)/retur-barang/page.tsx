// src/app/(With Sidebar)/retur-barang/page.tsx
//
// Daftar semua kasus Retur Barang PO (salah barang / rusak / spek beda) -
// pintu masuk GA, Purchasing, Finance & admin untuk memantau retur yang
// masih berjalan. Aksinya sendiri ada di kartu retur pada detail PO.

"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Content } from "@/components/content";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ListSearchInput } from "@/components/list-search-input";
import { TablePaginationFooter } from "@/components/table-pagination-footer";
import { ArrowRight } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/lib/toast";
import { cn, formatCurrency, formatDateFriendly } from "@/lib/utils";
import {
  caseOpen,
  caseQtyForDisplay,
  caseUnsettled,
  caseWrongAtHand,
  isReturnActive,
  roundQty,
  RETURN_EPS,
} from "@/lib/poReturn";
import {
  fetchReturnList,
  returnLink,
  ReturnListRow,
} from "@/services/poReturnService";
import {
  ReturnReasonBadge,
  ReturnStatusBadge,
} from "@/components/po-return/ReturnBadges";

const LIMIT_OPTIONS = [25, 50, 100] as const;
const SEARCHABLE = ["Kode retur", "Nama barang", "Part number", "Vendor"] as const;

const FILTERS: { value: string; label: string }[] = [
  { value: "active", label: "Berjalan" },
  { value: "Menunggu Verifikasi GA", label: "Laporan requester" },
  { value: "Menunggu Persetujuan Kerugian", label: "Kerugian" },
  { value: "done", label: "Selesai / batal" },
  { value: "", label: "Semua" },
];

const fmt = (n: number) => String(roundQty(n)).replace(".", ",");
const ageOf = (from: string, to?: string | null) => {
  const days = Math.floor(
    (new Date(to || Date.now()).getTime() - new Date(from).getTime()) / 86400000,
  );
  return days <= 0 ? "hari ini" : `${days} hari`;
};

export default function ReturBarangPage() {
  const [companyCode, setCompanyCode] = useState<string | undefined>();
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState("active");
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState<number>(25);
  const [rows, setRows] = useState<ReturnListRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    // ?q=<vendor> dari "Lihat riwayat" di pemilih vendor -> tampilkan semua
    // status untuk vendor itu.
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) {
      setSearchInput(q);
      setSearch(q);
      setStatus("");
    }
    const supabase = createClient();
    (async () => {
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (user) {
        const { data } = await supabase
          .from("profiles")
          .select("company")
          .eq("id", user.id)
          .single();
        setCompanyCode(data?.company || undefined);
      }
      setReady(true);
    })();
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput);
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    setLoading(true);
    fetchReturnList({ status, search, companyCode, page, pageSize: limit })
      .then((res) => {
        if (cancelled) return;
        setRows(res.rows);
        setTotal(res.total);
      })
      .catch((err) => toast.error("Gagal memuat retur", { description: err.message }))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [ready, status, search, companyCode, page, limit]);

  return (
    <Content
      className="col-span-12"
      title="Retur Barang PO"
      description="Barang dari vendor yang ditolak (salah barang, rusak, beda spesifikasi, dll.) beserta tindak lanjutnya. Klik baris untuk membuka kartu retur di detail PO."
    >
      <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter status retur">
          {FILTERS.map((f) => (
            <Button
              key={f.value || "all"}
              role="tab"
              aria-selected={status === f.value}
              size="sm"
              variant={status === f.value ? "default" : "outline"}
              onClick={() => {
                setStatus(f.value);
                setPage(1);
              }}
            >
              {f.label}
            </Button>
          ))}
        </div>
        <div className="md:ml-auto md:w-80">
          <ListSearchInput
            value={searchInput}
            onChange={setSearchInput}
            placeholder="Cari retur..."
            searchableFields={SEARCHABLE}
          />
        </div>
      </div>

      <div className="rounded-md border overflow-x-auto">
        <Table className="min-w-[960px]">
          <TableHeader>
            <TableRow>
              <TableHead>Kode Retur</TableHead>
              <TableHead>PO / MR</TableHead>
              <TableHead className="w-[28%]">Barang</TableHead>
              <TableHead>Qty</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Uang</TableHead>
              <TableHead>Umur</TableHead>
              <TableHead className="w-10" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              Array.from({ length: 5 }).map((_, i) => (
                <TableRow key={i}>
                  <TableCell colSpan={8}>
                    <Skeleton className="h-8 w-full" />
                  </TableCell>
                </TableRow>
              ))
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="h-24 text-center text-muted-foreground">
                  {status === "active" ? "Tidak ada retur yang sedang berjalan." : "Tidak ada data retur."}
                </TableCell>
              </TableRow>
            ) : (
              rows.map((c) => {
                const open = caseOpen(c);
                const gnow = caseWrongAtHand(c);
                const unsettled = caseUnsettled(c);
                const href = returnLink(c.po_id, c.id);
                return (
                  <TableRow key={c.id} className="group">
                    <TableCell>
                      <Link href={href} className="font-mono text-xs font-medium hover:underline">
                        {c.kode_retur}
                      </Link>
                      <div className="text-xs text-muted-foreground">{formatDateFriendly(c.created_at)}</div>
                    </TableCell>
                    <TableCell>
                      <Link href={`/purchase-order/${c.po_id}`} className="font-medium hover:underline">
                        {c.purchase_orders?.kode_po || `PO #${c.po_id}`}
                      </Link>
                      <div className="text-xs text-muted-foreground">
                        {c.mr_id ? (
                          <Link href={`/material-request/${c.mr_id}`} className="hover:underline">
                            {c.material_requests?.kode_mr || `MR #${c.mr_id}`}
                          </Link>
                        ) : (
                          "Tanpa MR"
                        )}
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="font-medium">{c.part_name}</div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <ReturnReasonBadge reason={c.reason} />
                        {c.vendor_name && <span>{c.vendor_name}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm">
                      <div>
                        {fmt(caseQtyForDisplay(c))} {c.uom || ""} {c.verified ? "ditolak" : "dilaporkan"}
                      </div>
                      {open > RETURN_EPS && isReturnActive(c.status) && (
                        <div className="text-xs font-medium text-rose-600 dark:text-rose-400">
                          {fmt(open)} masih ditunggu
                        </div>
                      )}
                      {gnow > RETURN_EPS && isReturnActive(c.status) && (
                        <div className="text-xs text-amber-600 dark:text-amber-400">
                          {fmt(gnow)} barang salah di tangan
                        </div>
                      )}
                    </TableCell>
                    <TableCell>
                      <ReturnStatusBadge status={c.status} />
                    </TableCell>
                    <TableCell className="text-right text-sm">
                      {Number(c.loss_charged) > 0 && (
                        <div className="text-red-600">Rugi {formatCurrency(Number(c.loss_charged))}</div>
                      )}
                      {unsettled > 0.001 && (
                        <div className="text-amber-600">{formatCurrency(unsettled)} belum beres</div>
                      )}
                      {Number(c.settled_tutup) + Number(c.settled_potongan) > 0 && (
                        <div className="text-xs text-muted-foreground">
                          kembali {formatCurrency(Number(c.settled_tutup) + Number(c.settled_potongan))}
                        </div>
                      )}
                      {!(Number(c.loss_charged) > 0) &&
                        !(unsettled > 0.001) &&
                        !(Number(c.settled_tutup) + Number(c.settled_potongan) > 0) && (
                          <span className="text-muted-foreground">-</span>
                        )}
                    </TableCell>
                    <TableCell className={cn("text-sm", !c.closed_at && "font-medium")}>
                      {ageOf(c.created_at, c.closed_at)}
                    </TableCell>
                    <TableCell>
                      <Button asChild variant="ghost" size="icon" className="h-8 w-8" aria-label="Buka retur">
                        <Link href={href}>
                          <ArrowRight className="h-4 w-4" />
                        </Link>
                      </Button>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </div>

      <TablePaginationFooter
        className="mt-4"
        currentPage={page}
        totalItems={total}
        limit={limit}
        limitOptions={LIMIT_OPTIONS}
        itemLabel="retur"
        onPageChange={setPage}
        onLimitChange={(v) => {
          setLimit(Number(v));
          setPage(1);
        }}
      />
    </Content>
  );
}
