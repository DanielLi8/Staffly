import Link from "next/link";

export const metadata = { title: "Not found – Staffly" };

export default function NotFound() {
  return (
    <main className="min-h-screen flex items-center justify-center px-4 bg-staffly-bg">
      <div className="card-base max-w-md p-6 space-y-3">
        <h1 className="page-title">Page not found</h1>
        <p className="text-sm text-neutral-600">
          This link doesn&apos;t go anywhere. The shift may have been removed, or the address is mistyped.
        </p>
        <Link href="/" className="inline-flex text-sm font-medium text-primary-700 hover:underline">
          Go to home
        </Link>
      </div>
    </main>
  );
}
