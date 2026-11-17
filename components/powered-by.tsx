/* Optional operator credit ("Powered by ..."), set per deployment with
   NEXT_PUBLIC_POWERED_BY_LABEL and NEXT_PUBLIC_POWERED_BY_URL. Renders
   nothing when the label is unset, so the open source build stays neutral. */
const LABEL = process.env.NEXT_PUBLIC_POWERED_BY_LABEL;
const URL = process.env.NEXT_PUBLIC_POWERED_BY_URL;

export default function PoweredBy({ className = "" }: { className?: string }) {
  if (!LABEL) return null;
  return (
    <p className={`text-caption text-faint ${className}`}>
      Powered by{" "}
      {URL ? (
        <a href={URL} target="_blank" rel="noopener" className="underline underline-offset-2 hover:text-muted">
          {LABEL}
        </a>
      ) : (
        LABEL
      )}
    </p>
  );
}
