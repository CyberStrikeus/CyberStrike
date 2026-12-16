import { DesktopOnboarding } from "@/components/cyberstrike/desktop-onboarding";
import { DesktopWorkspaceBridge } from "@/components/cyberstrike/desktop-workspace-bridge";
import { ProjectGate } from "@/components/cyberstrike/project-gate";
import { WorkspaceProvider } from "@/components/cyberstrike/workspace";
import { AppSidebar } from "@/components/layout/app-sidebar";
import { Header } from "@/components/layout/header";
import { SidebarProvider } from "@/components/ui/sidebar";
import { cn } from "@/lib/utils";

interface Props {
  children: React.ReactNode;
}

// Static export (output: "export") forbids server-side cookies(); the client
// `ui/sidebar` reads/writes the `sidebar_state` cookie itself, so we open by
// default here and let the client sync + persist.
export default function DashboardLayout({ children }: Props) {
  return (
    <div className="border-grid flex flex-1 flex-col">
      <SidebarProvider defaultOpen>
        <WorkspaceProvider>
          <DesktopWorkspaceBridge />
          <DesktopOnboarding />
          <ProjectGate>
            <AppSidebar />
            <div
              id="content"
              className={cn(
                "flex h-full w-full min-w-0 flex-col",
                "has-[div[data-layout=fixed]]:h-svh",
                "group-data-[scroll-locked=1]/body:h-full",
                "has-[data-layout=fixed]:group-data-[scroll-locked=1]/body:h-svh",
              )}
            >
              <Header />
              {children}
            </div>
          </ProjectGate>
        </WorkspaceProvider>
      </SidebarProvider>
    </div>
  );
}
