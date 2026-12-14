/** The title row every page starts with. */
/** `detail` sits beside the title on its line, smaller and quieter (Today's date, under "Tomorrow"). */
export default function PageHeading({ title, detail, description, children }) {
  return (
    <div className="page-heading">
      <div className="grid gap-1">
        <h1>{title}{detail ? <span className="ml-2 align-baseline text-base font-medium text-muted-foreground">{detail}</span> : null}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {children ? <div className="heading-actions">{children}</div> : null}
    </div>
  );
}
