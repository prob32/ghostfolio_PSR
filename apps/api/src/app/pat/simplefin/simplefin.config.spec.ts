import { getSimplefinConfig } from './simplefin.config';

describe('getSimplefinConfig', () => {
  it('is off, a dry run and limited to the brokerage by default', () => {
    expect(getSimplefinConfig({})).toMatchObject({
      dryRun: true,
      enabled: false,
      excludedAccountNames: ['checking'],
      maxRequestsPerDay: 6,
      organizations: ['schwab'],
      syncOnStartup: false
    });
  });

  it('reads the lists and caps the request budget', () => {
    expect(
      getSimplefinConfig({
        SIMPLEFIN_EXCLUDED_ACCOUNT_NAMES: ' checking , savings ,',
        SIMPLEFIN_MAX_REQUESTS_PER_DAY: '100',
        // An empty value counts as unset, hence a lone comma clears a list
        SIMPLEFIN_ORGANIZATIONS: ','
      })
    ).toMatchObject({
      excludedAccountNames: ['checking', 'savings'],
      maxRequestsPerDay: 24,
      organizations: []
    });
  });

  it('throws on an invalid value instead of ending the process', () => {
    expect(() => {
      return getSimplefinConfig({ SIMPLEFIN_LOOKBACK_DAYS: 'secret-value' });
    }).toThrow(
      'Invalid configuration of the SimpleFIN connector: SIMPLEFIN_LOOKBACK_DAYS'
    );
  });
});
