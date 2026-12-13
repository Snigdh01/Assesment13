import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApplyForm, InquiryForm } from '@/components/Forms';
import ListingCard from '@/components/ListingCard';
import SearchFilters from '@/components/SearchFilters';
import { DataState, StatusBadge } from '@/components/ui';
import type { Listing } from '@/lib/types';

afterEach(() => vi.restoreAllMocks());
const listing: Listing = { id: 'l1', title: 'Sunny 2BHK', description: null, asking_rent: 20000, available_from: '2026-01-01', unit_id: 'u', unit_number: '101', bedrooms: 2, bathrooms: 1, area_sqft: 800,
  property_id: 'p', property_name: 'Test Towers', address_line: '1 Test Rd', city: 'Bhopal', latitude: null, longitude: null, distance_km: 1.2 };

describe('SearchFilters', () => {
  it('shows an accessible validation error and does not search when min > max', async () => {
    const onSearch = vi.fn(); const u = userEvent.setup();
    render(<SearchFilters onSearch={onSearch} />);
    await u.type(screen.getByLabelText('Min rent'), '500'); await u.type(screen.getByLabelText('Max rent'), '100');
    await u.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least min rent/i);
    expect(screen.getByLabelText('Max rent')).toHaveAttribute('aria-invalid', 'true');
    expect(onSearch).not.toHaveBeenCalled();
  });
  it('submits parsed filters on valid input', async () => {
    const onSearch = vi.fn(); const u = userEvent.setup();
    render(<SearchFilters onSearch={onSearch} />);
    await u.type(screen.getByLabelText('City'), 'Bhopal'); await u.type(screen.getByLabelText('Max rent'), '25000');
    await u.click(screen.getByRole('button', { name: 'Search' }));
    expect(onSearch).toHaveBeenCalledWith(expect.objectContaining({ city: 'Bhopal', maxRent: 25000, sort: 'newest' }));
  });
});

describe('ListingCard / ui', () => {
  it('renders price, location and distance', () => {
    render(<ListingCard l={listing} />);
    expect(screen.getByRole('link', { name: 'Sunny 2BHK' })).toHaveAttribute('href', '/listings/l1');
    expect(screen.getByText(/₹20,000/)).toBeInTheDocument(); expect(screen.getByText(/1.2 km away/)).toBeInTheDocument();
  });
  it('DataState covers loading, error, empty, content', () => {
    const { rerender } = render(<DataState loading><p>c</p></DataState>);
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
    rerender(<DataState error={new Error('boom')}><p>c</p></DataState>); expect(screen.getByRole('alert')).toHaveTextContent('boom');
    rerender(<DataState empty emptyText="Nothing here"><p>c</p></DataState>); expect(screen.getByText('Nothing here')).toBeInTheDocument();
    rerender(<DataState><p>content</p></DataState>); expect(screen.getByText('content')).toBeInTheDocument();
  });
  it('StatusBadge humanises status', () => { render(<StatusBadge value="pending_signature" />); expect(screen.getByText('pending signature')).toBeInTheDocument(); });
});

describe('forms: success + failure paths', () => {
  it('InquiryForm validates before calling the API', async () => {
    const f = vi.spyOn(globalThis, 'fetch'); const u = userEvent.setup();
    render(<InquiryForm listingId="l1" />);
    await u.type(screen.getByLabelText('Message'), 'hi'); await u.click(screen.getByRole('button', { name: 'Send inquiry' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/at least 5/); expect(f).not.toHaveBeenCalled();
  });
  it('ApplyForm sends an Idempotency-Key and shows success; approval is not presented as tenancy', async () => {
    const f = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ data: { id: 'a1' } }), { status: 201 }));
    const u = userEvent.setup();
    render(<ApplyForm listingId="l1" />);
    await u.type(screen.getByLabelText('Desired start date'), '2026-03-01'); await u.click(screen.getByRole('button', { name: 'Submit application' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(/does not start a tenancy/i));
    const init = f.mock.calls[0][1] as RequestInit;
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toMatch(/.{8,}/);
    expect(JSON.parse(init.body as string)).toMatchObject({ desired_start: '2026-03-01', term_months: 11 });
  });
  it('ApplyForm surfaces a server conflict safely (duplicate application)', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ error: { code: 'DUPLICATE_APPLICATION', message: 'You already have an active application for this unit' } }), { status: 409 }));
    const u = userEvent.setup();
    render(<ApplyForm listingId="l1" />);
    await u.type(screen.getByLabelText('Desired start date'), '2026-03-01'); await u.click(screen.getByRole('button', { name: 'Submit application' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/already have an active application/);
  });
  it('ApplyForm shows a network error without leaking details', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('ECONNRESET internal-host'));
    const u = userEvent.setup();
    render(<ApplyForm listingId="l1" />);
    await u.type(screen.getByLabelText('Desired start date'), '2026-03-01'); await u.click(screen.getByRole('button', { name: 'Submit application' }));
    const a = await screen.findByRole('alert'); expect(a).toHaveTextContent(/Cannot reach the server/); expect(a).not.toHaveTextContent(/internal-host/);
  });
});
