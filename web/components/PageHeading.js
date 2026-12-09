/** The title row every page starts with. */
export default function PageHeading({ title, description, children }) {
  return (
    <div className="page-heading">
      <div className="grid gap-1">
        <h1>{title}</h1>
        {description ? <p className="page-description">{description}</p> : null}
      </div>
      {children ? <div className="heading-actions">{children}</div> : null}
    </div>
  );
}
