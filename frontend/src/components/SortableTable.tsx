import { useMemo, useState, type ReactNode } from 'react'

export interface SortableColumn {
  label: string
  sortValue?: (rowIndex: number) => string | number
}

export interface SortableRow {
  key: string | number
  cells: ReactNode[]
  sortKeys: Array<string | number>
}

export function SortableTable({
  caption,
  headers,
  rows,
  emptyMessage = 'Nothing matches the current filters.',
}: {
  caption: string
  headers: string[]
  rows: SortableRow[]
  emptyMessage?: string
}) {
  const [sortCol, setSortCol] = useState<number>(-1)
  const [sortDir, setSortDir] = useState<1 | -1>(1)

  const sortedRows = useMemo(() => {
    if (sortCol < 0) return rows
    return [...rows].sort((a, b) => {
      const av = a.sortKeys[sortCol] ?? ''
      const bv = b.sortKeys[sortCol] ?? ''
      if (av > bv) return sortDir
      if (av < bv) return -sortDir
      return 0
    })
  }, [rows, sortCol, sortDir])

  if (rows.length === 0) {
    return <p className="infobox">{emptyMessage}</p>
  }

  function toggleSort(index: number) {
    if (sortCol === index) {
      setSortDir((d) => (d === 1 ? -1 : 1))
    } else {
      setSortCol(index)
      setSortDir(1)
    }
  }

  return (
    <div className="table-wrap">
      <table>
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {headers.map((header, i) =>
              header === '' ? (
                <th key={i} scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              ) : (
                <th
                  key={header}
                  scope="col"
                  aria-sort={
                    sortCol === i ? (sortDir === 1 ? 'ascending' : 'descending') : 'none'
                  }
                >
                  <button type="button" className="sort-btn" onClick={() => toggleSort(i)}>
                    {header}
                  </button>
                </th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row) => (
            <tr key={row.key}>
              {row.cells.map((cell, idx) =>
                idx === 0 ? (
                  <th key={idx} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={idx}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function Pager({
  page,
  totalPages,
  label,
  onPageChange,
}: {
  page: number
  totalPages: number
  label?: string
  onPageChange: (nextPage: number) => void
}) {
  return (
    <div className="pager">
      <button
        type="button"
        className="btn ghost sm"
        disabled={page <= 0}
        onClick={() => onPageChange(page - 1)}
      >
        Previous
      </button>
      <span className="num">
        {label ?? `Page ${page + 1}${totalPages > 1 ? ` of ${totalPages}` : ''}`}
      </span>
      <button
        type="button"
        className="btn ghost sm"
        disabled={page + 1 >= totalPages}
        onClick={() => onPageChange(page + 1)}
      >
        Next
      </button>
    </div>
  )
}
