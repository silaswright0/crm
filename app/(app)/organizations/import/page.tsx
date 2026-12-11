import { redirect } from "next/navigation";

/** The import page used to be split by kind; one page now reads people, organizations, and deals. */
export default function OldImportPage() {
  redirect("/import");
}
