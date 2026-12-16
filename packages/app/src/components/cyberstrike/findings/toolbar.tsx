"use client";

import { Cross2Icon } from "@radix-ui/react-icons";
import { Table } from "@tanstack/react-table";
import { Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

import { DataTableFacetedFilter } from "./data-table-faceted-filter";
import { DataTableViewOptions } from "./data-table-view-options";
import { categories, severities, statuses, surfaces } from "./data";

export function FindingsToolbar<TData>({ table }: { table: Table<TData> }) {
  const isFiltered = table.getState().columnFilters.length > 0 || !!table.getState().globalFilter;

  // Asset filter options are the assets actually present in the loaded findings — derived from the
  // real rows, never a seed list. Severity/status/category/surface stay fixed vocabularies.
  const assets = Array.from(
    new Set(
      table
        .getCoreRowModel()
        .rows.map((r) => r.getValue("asset"))
        .filter((v): v is string => typeof v === "string" && !!v),
    ),
  )
    .sort()
    .map((v) => ({ value: v, label: v }));

  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex flex-1 flex-wrap items-center gap-2">
        <div className="relative w-full sm:w-[260px]">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            placeholder="Quick search — title, asset, endpoint, CWE…"
            value={(table.getState().globalFilter as string) ?? ""}
            onChange={(e) => table.setGlobalFilter(e.target.value)}
            className="h-8 pl-9"
          />
        </div>
        {table.getColumn("surface") && (
          <DataTableFacetedFilter column={table.getColumn("surface")} title="Surface" options={surfaces} />
        )}
        {table.getColumn("sev") && (
          <DataTableFacetedFilter column={table.getColumn("sev")} title="Severity" options={severities} />
        )}
        {table.getColumn("category") && (
          <DataTableFacetedFilter column={table.getColumn("category")} title="Category" options={categories} />
        )}
        {table.getColumn("asset") && (
          <DataTableFacetedFilter column={table.getColumn("asset")} title="Asset" options={assets} />
        )}
        {table.getColumn("status") && (
          <DataTableFacetedFilter column={table.getColumn("status")} title="Status" options={statuses} />
        )}
        {isFiltered && (
          <Button
            variant="ghost"
            onClick={() => {
              table.resetColumnFilters();
              table.setGlobalFilter("");
            }}
            className="h-8 px-2 lg:px-3"
          >
            Reset
            <Cross2Icon className="ml-2 h-4 w-4" />
          </Button>
        )}
      </div>
      <DataTableViewOptions table={table} />
    </div>
  );
}
