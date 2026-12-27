import Link from "next/link";

import { Pill, type PillTone } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { orderNoOf } from "@/lib/auth/find-person";
import { requirePlatformAdmin } from "@/lib/auth/session";
import { canStartRefund, staffRefundSelect } from "@/lib/commerce/refund-request";
import { db } from "@/lib/db";
import { formatIstDate } from "@/lib/ist";
import { formatMoney } from "@/lib/money";

import { StartRefund } from "./start-refund";

export const metadata = { title: "Orders" };

const ORDER_STATUS_TONE: Record<string, PillTone> = {
  DRAFT: "neutral",
  PENDING_PAYMENT: "distinction",
  PAID: "success",
  PARTIALLY_REFUNDED: "destructive",
  REFUNDED: "destructive",
  FAILED: "destructive",
  CANCELLED: "destructive",
  EXPIRED: "neutral",
};

/** The newest orders, or any one by its number. */
export default async function AdminOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const { user: staff } = await requirePlatformAdmin();
  const { q } = await searchParams;
  const typed = typeof q === "string" ? q.trim() : "";
  const orderNo = orderNoOf(typed);
  // Something that is no number finds nothing, instead of showing all.
  const orders = typed && orderNo === null ? [] : await db.order.findMany({
    where: { status: { not: "DRAFT" }, ...(orderNo !== null && { orderNo }) },
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      user: { select: { id: true, name: true, email: true } },
      items: { select: staffRefundSelect },
    },
  });

  return (
    <div className="space-y-6">
      <h1 className="font-display text-2xl font-medium tracking-tight sm:text-3xl">
        Orders
      </h1>
      <form className="flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="order-q">Order number</Label>
          <Input id="order-q" name="q" defaultValue={typed} inputMode="numeric" className="w-48" />
        </div>
        <Button type="submit" variant="outline">
          Find
        </Button>
      </form>
      <p className="text-sm text-muted-foreground">
        {!typed
          ? "The newest 100. An older one is found by its number."
          : orders.length === 0
            ? "There is no order with this number."
            : null}
      </p>
      <div className="overflow-x-auto rounded-2xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                #
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Buyer
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Items
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Status
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Total
              </TableHead>
              <TableHead className="text-xs font-bold uppercase text-muted-foreground">
                Date
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((o) => (
              <TableRow key={o.id} className="border-t border-border">
                <TableCell className="font-medium">#{o.orderNo}</TableCell>
                <TableCell>
                  <Link href={`/admin/accounts?q=${o.user.id}`} prefetch={false} className="hover:underline">
                    {o.user.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">{o.user.email}</div>
                </TableCell>
                <TableCell className="max-w-xs">
                  <ul className="space-y-2 text-sm">
                    {o.items.map((i) => (
                      <li key={i.id} className="space-y-1">
                        <p className="line-clamp-2">{i.title}</p>
                        {o.user.id !== staff.id && canStartRefund(i) ? (
                          <StartRefund orderItemId={i.id} title={i.title} isProject={i.productType === "PROJECT"} />
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell>
                  <Pill tone={ORDER_STATUS_TONE[o.status] ?? "neutral"}>
                    {o.status === "PAID" && o.totalMinor === 0n
                      ? "free"
                      : o.status.toLowerCase().replace(/_/g, " ")}
                  </Pill>
                </TableCell>
                <TableCell className="font-medium">{formatMoney(o.totalMinor)}</TableCell>
                <TableCell className="text-sm text-muted-foreground">
                  {formatIstDate(o.createdAt)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
