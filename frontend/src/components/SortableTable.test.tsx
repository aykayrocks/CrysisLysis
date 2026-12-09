import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { Pager, SortableTable } from './SortableTable'

describe('SortableTable', () => {
  const rows = [
    { key: 1, cells: ['Facility A', '5'], sortKeys: ['Facility A', 5] },
    { key: 2, cells: ['Facility B', '20'], sortKeys: ['Facility B', 20] },
  ]

  it('sorts rows by the selected column and toggles direction', () => {
    render(<SortableTable caption="Inventory" headers={['Facility', 'Units']} rows={rows} />)
    const units = screen.getByRole('button', { name: 'Units' })

    fireEvent.click(units)
    expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Facility A', 'Facility B'])
    expect(units.closest('th')).toHaveAttribute('aria-sort', 'ascending')

    fireEvent.click(units)
    expect(screen.getAllByRole('rowheader').map((cell) => cell.textContent)).toEqual(['Facility B', 'Facility A'])
    expect(units.closest('th')).toHaveAttribute('aria-sort', 'descending')
  })

  it('renders the supplied empty state', () => {
    render(<SortableTable caption="Inventory" headers={['Facility']} rows={[]} emptyMessage="No stock lines." />)
    expect(screen.getByText('No stock lines.')).toBeInTheDocument()
  })
})

describe('Pager', () => {
  it('disables boundary controls and reports the selected page', () => {
    const onPageChange = vi.fn()
    render(<Pager page={0} totalPages={3} onPageChange={onPageChange} />)

    expect(screen.getByText('Page 1 of 3')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(onPageChange).toHaveBeenCalledWith(1)
  })
})
