"use client";

import { Check, ChevronsUpDown, FolderKanban, Plus } from "lucide-react";
import * as React from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { NewProjectDialog } from "@/components/cyberstrike/new-project";
import { useWorkspace } from "@/components/cyberstrike/workspace";

interface Props {
  teams: {
    name: string;
    logo: React.ElementType;
    plan: string;
  }[];
}

export function TeamSwitcher({ teams }: Props) {
  const { isMobile } = useSidebar();
  const { id, setId, projects } = useWorkspace();

  const [open, setOpen] = React.useState(false);

  const activeIndex = Math.max(0, projects.findIndex((p) => p.id === id));
  const logoFor = (i: number) => teams[i]?.logo ?? FolderKanban;
  const active = projects[activeIndex] ?? projects[0];
  const ActiveLogo = logoFor(activeIndex);

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              className="app-no-drag ring-sidebar-ring/50 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground focus-visible:ring-1"
            >
              <div className="border-muted-foreground/25 flex aspect-square size-8 items-center justify-center rounded-lg border bg-transparent">
                <ActiveLogo className="size-4" />
              </div>
              <div className="grid flex-1 text-left text-xs leading-tight">
                <span className="truncate font-semibold">{active?.name}</span>
                <span className="truncate text-xs text-muted-foreground">
                  Project · {active?.status}
                </span>
              </div>
              <ChevronsUpDown className="ml-auto" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-64 rounded-lg"
            align="start"
            side={isMobile ? "bottom" : "right"}
            sideOffset={4}
          >
            <DropdownMenuLabel className="text-muted-foreground text-xs">
              Projects
            </DropdownMenuLabel>
            {projects.map((p, index) => {
              const Logo = logoFor(index);
              return (
                <DropdownMenuItem
                  key={p.id}
                  onClick={() => setId(p.id)}
                  className="gap-2 p-2"
                >
                  <div className="flex size-6 items-center justify-center rounded-sm border">
                    <Logo className="size-4 shrink-0" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate">{p.name}</div>
                    <div className="truncate text-xs text-muted-foreground">{p.status}</div>
                  </div>
                  {p.id === id ? (
                    <Check className="size-4 text-emerald-500" />
                  ) : (
                    <DropdownMenuShortcut>⌘{index + 1}</DropdownMenuShortcut>
                  )}
                </DropdownMenuItem>
              );
            })}
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setOpen(true)} className="gap-2 p-2">
              <div className="bg-background flex size-6 items-center justify-center rounded-md border">
                <Plus className="size-4" />
              </div>
              <div className="text-muted-foreground font-medium">New project</div>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>

      {/* Shared create-project dialog */}
      <NewProjectDialog open={open} onOpenChange={setOpen} />
    </SidebarMenu>
  );
}
