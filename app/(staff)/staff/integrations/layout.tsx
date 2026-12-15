import { FeatureGate } from "@/components/features/feature-gate";

export default function Layout({ children }: { children: React.ReactNode }) {
  return <FeatureGate feature="integrations_page">{children}</FeatureGate>;
}
