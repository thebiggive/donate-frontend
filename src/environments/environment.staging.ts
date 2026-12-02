// This file can be replaced during build by using the `fileReplacements` array.
// `ng build --prod` replaces `environment.ts` with `environment.production.ts` unless a `--configuration` is also provided.
// The list of file replacements can be found in `angular.json`.
//
// see also src/app/featureFlags.ts

import { Environment } from './environment.interface';

export const environment: Environment = {
  friendlyCaptchaSiteKey: 'FCMIOJ2ARSHLBGAJ',
  // Test key: always passes. https://developers.cloudflare.com/turnstile/troubleshooting/testing/#test-sitekeys
  turnstileSiteKey: '1x00000000000000000000BB',
  environmentId: 'staging',
  production: false,
  productionLike: true,
  creditTipsCampaign: 'a056900002LDXWgAAP',
  creditDonationsEnabled: true, // Whether the donation start page offers credit for settlement. Credit purchase page is always available.
  donateEcsIntermediateHost: 'donate-ecs-staging.thebiggivetest.org.uk',
  // For staging-like SSR testing local builds
  // donateUriPrefix: 'http://localhost:4000',
  donateUriPrefix: 'https://donate-staging.thebiggivetest.org.uk',
  blogUriPrefix: 'https://wp-staging.thebiggivetest.org.uk',
  sharedCookieDomain: '.thebiggivetest.org.uk',
  experienceUriPrefix: 'https://thebiggive--full.sandbox.my.site.com',
  matchbotApiOrigin: 'https://matchbot-staging.thebiggivetest.org.uk',
  matchbotApiPrefix: 'https://matchbot-staging.thebiggivetest.org.uk/v1',
  getSiteControlId: '97792',
  identityApiPrefix: 'https://identity-staging.thebiggivetest.org.uk/v1',
  imageHosts: ['images-staging.thebiggivetest.org.uk', 'images-production.thebiggive.org.uk'],
  matomoSiteId: 4,
  matomoNonZeroTipGoalId: 1,
  matomoPayByBankGoalId: 4,
  matomoAbTest: {
    name: 'payment_method_order_2026_test',
    variantName: 'B',
    startDate: '2026/03/12 15:00:00 UTC',
    endDate: undefined,
  },
  minimumCreditAmount: 500,
  maximumCreditAmount: 500_000,
  psps: {
    stripe: {
      publishableKey:
        'pk_test_51GxbdTKkGuKkxwBNorvoPNKbbvEAwCjxfxOBd8lFZWAVkbJoXdFEDXOrbBbebAotP0vqLSntrLzs0Fvr7P7n0yjO00E3c61L5W',
    },
    ryft: {
      publicKey: 'pk_sandbox_xUO+D9iWyM2C1TLkEcaKejCRDum2ij1xx3Y/4NBdCOpzJtkrgv4Mj4py4itFNhAz',
    },
  },
  showDebugInfo: false,
};
