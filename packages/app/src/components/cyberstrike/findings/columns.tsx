"use client";

import { ColumnDef } from "@tanstack/react-table";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";

import { cn } from "@/lib/utils";

import { SevBadge, StatusBadge } from "./badges";
import { DataTableColumnHeader } from "./data-table-column-header";
import { type Finding, sevMeta, surfaceMeta } from "./data";

const includesFilter = (row: { getValue: (id: string) => unknown }, id: string, value: string[]) =>
  value.includes(row.getValue(id) as string);

export const columns: ColumnDef<Finding>[] = [
  {
    id: "select",
    header: ({ table }) => (
      <Checkbox
        checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && "indeterminate")}
        onCheckedChange={(v) => table.toggleAllPageRowsSelected(!!v)}
        aria-label="Select all"
        className="translate-y-[2px]"
        onClick={(e) => e.stopPropagation()}
      />
    ),
    cell: ({ row }) => (
      <Checkbox
        checked={row.getIsSelected()}
        onCheckedChange={(v) => row.toggleSelected(!!v)}
        aria-label="Select row"
        className="translate-y-[2px]"
        onClick={(e) => e.stopPropagation()}
      />
    ),
    enableSorting: false,
    enableHiding: false,
  },
  {
    accessorKey: "sev",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Severity" />,
    cell: ({ row }) => <SevBadge s={row.original.sev} />,
    sortingFn: (a, b) => sevMeta[b.original.sev].order - sevMeta[a.original.sev].order,
    filterFn: includesFilter,
  },
  {
    accessorKey: "title",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Finding" />,
    cell: ({ row }) => (
      <div className="flex min-w-0 flex-col">
        <span className="truncate font-medium">{row.original.title}</span>
        <span className="truncate font-mono text-xs text-muted-foreground">{row.original.endpoint}</span>
      </div>
    ),
    enableHiding: false,
  },
  {
    accessorKey: "surface",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Surface" />,
    cell: ({ row }) => (
      <span className="flex items-center gap-1.5 text-sm">
        <span className={cn("size-1.5 rounded-full", surfaceMeta[row.original.surface].dot)} />
        {row.original.surface}
      </span>
    ),
    filterFn: includesFilter,
  },
  {
    accessorKey: "asset",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Asset" />,
    cell: ({ row }) => <span className="text-sm text-muted-foreground">{row.original.asset}</span>,
    filterFn: includesFilter,
  },
  {
    accessorKey: "category",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Category" />,
    cell: ({ row }) => (
      <Badge variant="outline" className="font-normal text-muted-foreground">
        {row.original.category}
      </Badge>
    ),
    filterFn: includesFilter,
  },
  {
    accessorKey: "status",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Status" />,
    cell: ({ row }) => <StatusBadge s={row.original.status} />,
    filterFn: includesFilter,
  },
  {
    accessorKey: "cvss",
    header: ({ column }) => <DataTableColumnHeader column={column} title="CVSS" className="justify-end" />,
    cell: ({ row }) => (
      <div className="text-right font-semibold tabular-nums">{row.original.cvss.toFixed(1)}</div>
    ),
  },
  {
    accessorKey: "mins",
    header: ({ column }) => <DataTableColumnHeader column={column} title="Age" />,
    cell: ({ row }) => <span className="whitespace-nowrap text-xs text-muted-foreground">{row.original.age}</span>,
  },
];
