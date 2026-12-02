import { ApplicationConfig, ErrorHandler, inject, PLATFORM_ID, provideAppInitializer } from '@angular/core';
import {
  provideRouter,
  withComponentInputBinding,
  withInMemoryScrolling,
  withRouterConfig,
  TitleStrategy,
} from '@angular/router';
import { APP_BASE_HREF, isPlatformBrowser, isPlatformServer } from '@angular/common';
import {
  HttpErrorResponse,
  HttpEvent,
  HttpInterceptorFn,
  provideHttpClient,
  withInterceptors,
} from '@angular/common/http';
import { MAT_CHECKBOX_DEFAULT_OPTIONS } from '@angular/material/checkbox';
import { MAT_RADIO_DEFAULT_OPTIONS } from '@angular/material/radio';
import { provideClientHydration } from '@angular/platform-browser';
import { defineCustomElements } from '@biggive/components/loader';
import { setAssetPath } from '@biggive/components/dist/components';
import { provideMatomo, withRouteData, withRouter } from 'ngx-matomo-client';
import { LOCAL_STORAGE } from 'ngx-webstorage-service';
import { Observable, catchError, switchMap, take, throwError, timeout } from 'rxjs';
import { register as registerSwiper } from 'swiper/element/bundle';

import { routes } from './app.routes';
import { BigGiveTitleStrategy } from '../BigGiveTitleStrategy';
import { CloudflareService } from './cloudflare.service';
import { TBG_DONATE_STORAGE } from './donation.service';
import { environment } from '../environments/environment';
import { BrowserErrorHandler } from './BrowserErrorHandler';
import { SSR_CLOUDFLARE_TOKEN } from './ssr-token';

const internalApiHosts = [new URL(environment.matchbotApiOrigin).host, new URL(environment.identityApiPrefix).host];
const ssrTrustedHosts = [...internalApiHosts, new URL(environment.donateUriPrefix).host];

export const donateSsrHeaderInterceptor: HttpInterceptorFn = (req, next) => {
  const platformId = inject(PLATFORM_ID);
  const token = inject(SSR_CLOUDFLARE_TOKEN, { optional: true });

  if (
    isPlatformServer(platformId) &&
    token &&
    ssrTrustedHosts.includes(new URL(req.url, environment.donateUriPrefix).host)
  ) {
    req = req.clone({
      setHeaders: {
        'X-TBG-Donate-SSR-Token': token,
      },
    });
  }

  return next(req);
};

// Ensure Cloudflare clearance cookies can be sent on to MatchBot & Identity. Unlike the above
// this can happen regardless of whether the request is server or client side. Also handles certain
// response errors that suggest bot interception (& later Turnstile success) from Cloudflare, to
// improve Turnstile UX.
export const cloudflareInterceptor: HttpInterceptorFn = (req, next) => {
  const cfService = inject(CloudflareService);
  const platformId = inject(PLATFORM_ID);

  const isInternal = internalApiHosts.includes(new URL(req.url, environment.donateUriPrefix).host);
  if (isInternal) {
    req = req.clone({
      withCredentials: true,
    });
  }

  const handleWithRetry = (request: typeof req, retriesLeft = 2): Observable<HttpEvent<unknown>> => {
    const challengePassVersion = cfService.getChallengePassVersion();

    return next(request).pipe(
      catchError((error: HttpErrorResponse) => {
        // Could in theory be a later 403 from the API, but showing an extra Turnstile is relatively harmless and that should be rare.
        const isProbablyCloudflareBlock =
          retriesLeft > 0 &&
          Boolean(environment.turnstileSiteKey) &&
          isPlatformBrowser(platformId) &&
          (error.status === 403 || error.status === 503 || (error.status === 0 && isInternal));

        if (isProbablyCloudflareBlock) {
          if (cfService.hasChallengePassedSince(challengePassVersion)) {
            return handleWithRetry(request, retriesLeft - 1);
          }

          cfService.notifyBlocked();

          // Pause request until Turnstile emits, then retry with cf_clearance cookie.
          // Timeout after 30 seconds if the user leaves Turnstile uncompleted or navigation is blocked.
          return cfService.challengePassed$.pipe(
            take(1),
            timeout({
              each: 30_000,
              with: () => throwError(() => error),
            }),
            switchMap(() => handleWithRetry(request, retriesLeft - 1)),
          );
        }

        return throwError(() => error);
      }),
    );
  };

  return handleWithRetry(req);
};

export const appConfig: ApplicationConfig = {
  providers: [
    provideAppInitializer(async () => {
      registerSwiper();
      setAssetPath(`${environment.donateUriPrefix}/assets`);
      if (globalThis.window) {
        await defineCustomElements();
      }
    }),
    // Modern defaults mean this turns on incremental hydration & event replay too.
    // https://angular.dev/guide/incremental-hydration#how-do-you-enable-incremental-hydration-in-angular
    // https://angular.dev/guide/hydration#capturing-and-replaying-events
    provideClientHydration(),
    provideRouter(
      routes,
      withComponentInputBinding(),
      withInMemoryScrolling({
        // Stop Explore filter/map updates making the page jump. See AppComponent.viewportScroller.
        scrollPositionRestoration: 'disabled',
        anchorScrolling: 'enabled',
      }),
      // Allows Explore & home logo links to clear search filters in ExploreComponent
      withRouterConfig({ onSameUrlNavigation: 'reload' }),
    ),
    // For route resolvers etc.
    provideHttpClient(withInterceptors([cloudflareInterceptor, donateSsrHeaderInterceptor])),
    provideMatomo(
      {
        siteId: environment.matomoSiteId?.toString() || '',
        trackerUrl: 'https://biggive.matomo.cloud',
        mode: 'auto',
        requireConsent: 'cookie',
      },
      withRouter(),
      withRouteData(),
    ),
    { provide: APP_BASE_HREF, useValue: '/' },
    { provide: TBG_DONATE_STORAGE, useExisting: LOCAL_STORAGE },
    { provide: MAT_CHECKBOX_DEFAULT_OPTIONS, useValue: { color: 'primary' } },
    { provide: MAT_RADIO_DEFAULT_OPTIONS, useValue: { color: 'primary' } },
    { provide: TitleStrategy, useClass: BigGiveTitleStrategy },
    { provide: ErrorHandler, useClass: BrowserErrorHandler },
  ],
};
