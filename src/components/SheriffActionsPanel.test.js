import { render, screen, within } from '@testing-library/react';
import SheriffActionsPanel, { sheriffCounty } from './SheriffActionsPanel';
import { fetchSheriffActions } from '../services/sheriffActions';

jest.mock('../services/sheriffActions', () => ({ fetchSheriffActions: jest.fn() }));

const row = (o) => ({
  id: 1, official_id: null, subject_name: 'Test Person', office_title: 'Former Sheriff, Test County',
  authority: 'Test Authority', status: 'violation_found', action_date: '2025-03-07',
  action_date_label: 'Commission action', summary: 'Test summary.', penalty: null,
  source_title: 'Test source', source_url: 'https://www.flsenate.gov/x', ...o,
});

test('reads the county from both title formats', () => {
  expect(sheriffCounty('Sheriff, St. Lucie County')).toBe('St. Lucie');
  expect(sheriffCounty('Flagler County Sheriff')).toBe('Flagler');
  expect(sheriffCounty('Mayor')).toBeNull();
});

test('keeps another sheriff\'s record apart from the current sheriff', async () => {
  fetchSheriffActions.mockResolvedValue({ county: 'Flagler', items: [row({ subject_name: 'Earlier Sheriff' })] });
  render(<SheriffActionsPanel officialId={427} title="Flagler County Sheriff" />);
  await screen.findByText('Earlier Sheriff');
  expect(screen.getByText('Others who have served as Flagler County sheriff')).toBeInTheDocument();
  expect(screen.queryByText('Actions on record')).toBeNull();
  expect(screen.getByText('Commission action: Mar 7, 2025')).toBeInTheDocument();
});

test('shows a cleared case under no violation found, not as an action', async () => {
  fetchSheriffActions.mockResolvedValue({ county: 'Lee', items: [row({ official_id: 476, status: 'no_probable_cause' })] });
  render(<SheriffActionsPanel officialId={476} title="Sheriff, Lee County" />);
  const h = await screen.findByText('Reviewed, no violation found');
  expect(within(h.parentElement).getByText('No probable cause')).toBeInTheDocument();
  expect(screen.queryByText('Actions on record')).toBeNull();
});

test('renders nothing when there are no records', async () => {
  fetchSheriffActions.mockResolvedValue({ county: null, items: [] });
  const { container } = render(<SheriffActionsPanel officialId={477} title="Sheriff, Polk County" />);
  await Promise.resolve();
  expect(container).toBeEmptyDOMElement();
});
