import { PLATFORM_ID } from '@angular/core';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';

import { environment } from '../environments/environment';
import { CloudflareService } from './cloudflare.service';
import { cloudflareInterceptor, donateSsrHeaderInterceptor } from './app.config';
import { SSR_CLOUDFLARE_TOKEN } from './ssr-token';

const jasmineExpect = expect as unknown as (actual: unknown) => {
  toBe(expected: unknown): void;
  toEqual(expected: unknown): void;
  toBeTrue(): void;
  toBeFalse(): void;
};

describe('cloudflareInterceptor', () => {
  const apiUrl = `${environment.matchbotApiOrigin}/v1/campaigns`;
  let httpTestingController: HttpTestingController;
  let cloudflareService: CloudflareService;
  const originalTurnstileSiteKey = environment.turnstileSiteKey;

  beforeEach(() => {
    // Provide a non-null site key so we can see interception doing something without changing the general
    // value which would make e2e's hang unless we also do more cypress interception.
    environment.turnstileSiteKey = 'test-site-key';
  });

  afterEach(() => {
    environment.turnstileSiteKey = originalTurnstileSiteKey;
    httpTestingController.verify();
  });

  function configure(platformId: string) {
    TestBed.configureTestingModule({
      providers: [
        { provide: PLATFORM_ID, useValue: platformId },
        { provide: SSR_CLOUDFLARE_TOKEN, useValue: 'test-ssr-token' },
        provideHttpClient(withInterceptors([cloudflareInterceptor, donateSsrHeaderInterceptor])),
        provideHttpClientTesting(),
      ],
    });

    httpTestingController = TestBed.inject(HttpTestingController);
    cloudflareService = TestBed.inject(CloudflareService);
  }

  it('does not wait for a Turnstile event during SSR', () => {
    configure('server');
    let receivedStatus: number | undefined;

    TestBed.inject(HttpClient)
      .get(apiUrl)
      .subscribe({ error: (error) => (receivedStatus = error.status) });

    httpTestingController.expectOne(apiUrl).flush('blocked', {
      status: 403,
      statusText: 'Forbidden',
    });

    jasmineExpect(receivedStatus).toBe(403);
    jasmineExpect(cloudflareService.isBlocked()).toBeFalse();
  });

  it('adds the SSR bypass token to requests back to Donate', () => {
    configure('server');
    const assetUrl = new URL('/assets/map/counties.geojson', environment.donateUriPrefix).toString();

    TestBed.inject(HttpClient).get(assetUrl).subscribe();

    const request = httpTestingController.expectOne(assetUrl);
    jasmineExpect(request.request.headers.get('X-TBG-Donate-SSR-Token')).toBe('test-ssr-token');
    request.flush({ type: 'FeatureCollection', features: [] });
  });

  it('does not expose the SSR bypass token to browser requests', () => {
    configure('browser');
    const assetUrl = new URL('/assets/map/counties.geojson', environment.donateUriPrefix).toString();

    TestBed.inject(HttpClient).get(assetUrl).subscribe();

    const request = httpTestingController.expectOne(assetUrl);
    jasmineExpect(request.request.headers.has('X-TBG-Donate-SSR-Token')).toBeFalse();
    request.flush({ type: 'FeatureCollection', features: [] });
  });

  it('retries a blocked browser request after Turnstile passes', () => {
    configure('browser');
    let receivedBody: unknown;

    TestBed.inject(HttpClient)
      .get(apiUrl)
      .subscribe((body) => {
        receivedBody = body;
      });

    httpTestingController.expectOne(apiUrl).flush('blocked', {
      status: 403,
      statusText: 'Forbidden',
    });
    jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

    cloudflareService.notifyPassed();
    const retry = httpTestingController.expectOne(apiUrl);
    jasmineExpect(retry.request.withCredentials).toBeTrue();
    retry.flush({ campaigns: [] });

    jasmineExpect(receivedBody).toEqual({ campaigns: [] });
  });

  it('retries when Turnstile passes before an in-flight request returns blocked', () => {
    configure('browser');
    let receivedBody: unknown;

    TestBed.inject(HttpClient)
      .get(apiUrl)
      .subscribe((body) => {
        receivedBody = body;
      });

    cloudflareService.notifyPassed();
    httpTestingController.expectOne(apiUrl).flush('blocked', {
      status: 403,
      statusText: 'Forbidden',
    });

    const retry = httpTestingController.expectOne(apiUrl);
    jasmineExpect(cloudflareService.isBlocked()).toBeFalse();
    retry.flush({ campaigns: [] });

    jasmineExpect(receivedBody).toEqual({ campaigns: [] });
  });

  it('retries a CORS-blocked (status 0) browser request to internal API after Turnstile passes', () => {
    configure('browser');
    let receivedBody: unknown;

    TestBed.inject(HttpClient)
      .get(apiUrl)
      .subscribe((body) => {
        receivedBody = body;
      });

    httpTestingController.expectOne(apiUrl).error(new ProgressEvent('error'), {
      status: 0,
      statusText: 'Unknown Error',
    });
    jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

    cloudflareService.notifyPassed();
    const retry = httpTestingController.expectOne(apiUrl);
    jasmineExpect(retry.request.withCredentials).toBeTrue();
    retry.flush({ campaigns: [] });

    jasmineExpect(receivedBody).toEqual({ campaigns: [] });
  });

  it('safely handles relative request URLs without throwing', () => {
    configure('browser');
    let receivedBody: unknown;

    TestBed.inject(HttpClient)
      .get('/assets/map/counties.geojson')
      .subscribe((body) => {
        receivedBody = body;
      });

    const request = httpTestingController.expectOne('/assets/map/counties.geojson');
    request.flush({ type: 'FeatureCollection', features: [] });

    jasmineExpect(receivedBody).toEqual({ type: 'FeatureCollection', features: [] });
  });

  it('handles repeated Cloudflare challenges on retried requests', () => {
    configure('browser');
    let receivedBody: unknown;

    TestBed.inject(HttpClient)
      .get(apiUrl)
      .subscribe((body) => {
        receivedBody = body;
      });

    httpTestingController.expectOne(apiUrl).flush('blocked 1', {
      status: 403,
      statusText: 'Forbidden',
    });
    jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

    cloudflareService.notifyPassed();

    const retry1 = httpTestingController.expectOne(apiUrl);
    retry1.flush('blocked 2', {
      status: 403,
      statusText: 'Forbidden',
    });
    jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

    cloudflareService.notifyPassed();

    const retry2 = httpTestingController.expectOne(apiUrl);
    retry2.flush({ campaigns: ['success'] });

    jasmineExpect(receivedBody).toEqual({ campaigns: ['success'] });
  });

  it('stops retrying and throws error when retry limit is exceeded', () => {
    configure('browser');
    let receivedStatus: number | undefined;

    TestBed.inject(HttpClient)
      .get(apiUrl)
      .subscribe({
        next: () => {},
        error: (err) => {
          receivedStatus = err.status;
        },
      });

    // Initial request blocked
    httpTestingController.expectOne(apiUrl).flush('blocked 1', {
      status: 403,
      statusText: 'Forbidden',
    });
    jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

    // Retry 1
    cloudflareService.notifyPassed();
    const retry1 = httpTestingController.expectOne(apiUrl);
    retry1.flush('blocked 2', {
      status: 403,
      statusText: 'Forbidden',
    });
    jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

    // Retry 2
    cloudflareService.notifyPassed();
    const retry2 = httpTestingController.expectOne(apiUrl);
    retry2.flush('blocked 3', {
      status: 403,
      statusText: 'Forbidden',
    });

    // Should not retry further and instead pass error to subscriber
    httpTestingController.expectNone(apiUrl);
    jasmineExpect(receivedStatus).toBe(403);
  });

  it('times out and throws error if Turnstile is not passed within 30 seconds', () => {
    jasmine.clock().install();
    try {
      configure('browser');
      let receivedStatus: number | undefined;

      TestBed.inject(HttpClient)
        .get(apiUrl)
        .subscribe({
          next: () => {},
          error: (err) => {
            receivedStatus = err.status;
          },
        });

      httpTestingController.expectOne(apiUrl).flush('blocked', {
        status: 403,
        statusText: 'Forbidden',
      });
      jasmineExpect(cloudflareService.isBlocked()).toBeTrue();

      jasmine.clock().tick(30_000);

      jasmineExpect(receivedStatus).toBe(403);
    } finally {
      jasmine.clock().uninstall();
    }
  });
});
