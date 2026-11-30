import { Search, X } from "lucide-react";

export const adminListSelectClass = "h-11 min-w-0 rounded-xl border border-darkBlue/10 bg-white px-3 text-sm text-darkBlue outline-none transition focus:border-blue/50 focus:ring-2 focus:ring-blue/20";
export const adminListRowClass = "grid items-center gap-2 px-4 py-3 hover:bg-lightGrey/50 tablet:table-row tablet:[&>td]:border-t tablet:[&>td]:border-darkBlue/10 tablet:[&>td]:px-4 tablet:[&>td]:py-3";
export const adminListActionClass = "inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border border-darkBlue/10 bg-white p-2 text-sm font-semibold text-darkBlue transition hover:bg-darkBlue/5 disabled:opacity-60";
export const adminListIconClass = "grid size-9 shrink-0 place-items-center rounded-xl bg-blue/10 text-blue";

export function AdminListFilters({ search, onSearch, placeholder, label, children }) {
  return (
    <div className="flex flex-col gap-2 rounded-2xl border border-darkBlue/10 bg-white/50 p-3 shadow-sm midTablet:flex-row midTablet:items-center">
      <div className="relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-darkBlue/40" />
        <input
          type="search"
          value={search}
          onChange={(event) => onSearch(event.target.value)}
          placeholder={placeholder}
          aria-label={label}
          className="h-11 w-full rounded-xl border border-darkBlue/10 bg-white py-2 pl-10 pr-10 text-sm text-darkBlue outline-none transition placeholder:text-darkBlue/40 focus:border-blue/50 focus:ring-2 focus:ring-blue/20 [&::-webkit-search-cancel-button]:hidden"
        />
        {search ? (
          <button
            type="button"
            onClick={() => onSearch("")}
            className="absolute right-3 top-1/2 inline-flex size-6 -translate-y-1/2 items-center justify-center rounded-lg text-darkBlue/45 transition hover:bg-darkBlue/5 hover:text-darkBlue"
            aria-label="Effacer la recherche"
          >
            <X className="size-4" />
          </button>
        ) : null}
      </div>
      {children}
    </div>
  );
}

export function AdminListTable({ columns, children }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-darkBlue/10 bg-white/75 shadow-sm">
      <table className="block w-full text-left text-sm tablet:table tablet:table-fixed">
        <thead className="sr-only bg-lightGrey/65 text-xs font-semibold text-darkBlue/75 tablet:not-sr-only tablet:table-header-group">
          <tr>
            {columns.map(({ label, className = "" }) => (
              <th key={label} scope="col" className={`px-4 py-3 ${className}`}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody className="block divide-y divide-darkBlue/10 tablet:table-row-group">{children}</tbody>
      </table>
    </div>
  );
}
