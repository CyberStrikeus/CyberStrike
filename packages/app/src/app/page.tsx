import { redirect } from "next/navigation";

/** Default entry: send visitors into the CyberStrike dashboard shell. */
export default function HomePage() {
  redirect("/cs/dashboard");
}
