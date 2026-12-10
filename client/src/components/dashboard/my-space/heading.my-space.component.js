export default function MySpaceHeading({ icon: Icon, title, description }) {
  return <div className="flex min-w-0 items-center gap-3">
    <span className="inline-flex size-12 shrink-0 items-center justify-center rounded-2xl border border-darkBlue/10 bg-white text-blue shadow-sm">
      <Icon className="size-5" aria-hidden="true" />
    </span>
    <div className="min-w-0">
      <h1 className="text-xl font-semibold text-darkBlue">{title}</h1>
      <p className="text-sm text-darkBlue/60">{description}</p>
    </div>
  </div>;
}
