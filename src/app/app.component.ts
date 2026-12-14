import { APP_BASE_HREF, isPlatformBrowser, AsyncPipe, ViewportScroller } from '@angular/common';
import {
  AfterViewInit,
  Component,
  HostListener,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  computed,
  effect,
  signal,
  ViewChild,
  WritableSignal,
  inject,
  ChangeDetectionStrategy,
  afterNextRender,
  ChangeDetectorRef,
} from '@angular/core';
import { Event as RouterEvent, NavigationEnd, NavigationStart, Router, RouterOutlet, Scroll } from '@angular/router';
import { BiggiveMainMenu, BiggiveFooter, BiggiveCookieBanner } from '@biggive/components-angular';
import { MatomoTracker } from 'ngx-matomo-client';
import { filter, map } from 'rxjs/operators';

import { DonationService } from './donation.service';
import { GetSiteControlService } from './getsitecontrol.service';
import { NavigationService } from './navigation.service';
import { IdentityService } from './identity.service';
import { environment } from '../environments/environment';
import { flags } from './featureFlags';
import {
  AgreedToCookieTypes,
  agreesToAnalyticsAndTracking,
  agreesToThirdParty,
  CookiePreferences,
  CookiePreferenceService,
} from './cookiePreference.service';
import { CloudflareService } from './cloudflare.service';
import { Toast } from './toast.service';
import { Observable, Subscription } from 'rxjs';
import { supportedBrowsers } from '../supportedBrowsers';
import { detect } from 'detect-browser';

declare global {
  interface Window {
    onTurnstileSuccess?: (token: string) => void;
    onTurnstileExpired?: () => void;
    onTurnstileError?: (errorCode?: string | number) => void;
  }
}

@Component({
  selector: 'app-root',
  templateUrl: './app.component.html',
  styleUrl: 'app.component.scss',
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [AsyncPipe, BiggiveCookieBanner, BiggiveFooter, BiggiveMainMenu, RouterOutlet],
})
export class AppComponent implements AfterViewInit, OnDestroy, OnInit {
  private baseHref = inject(APP_BASE_HREF);
  private cdr = inject(ChangeDetectorRef);
  protected cfService = inject(CloudflareService);
  private identityService = inject(IdentityService);
  private donationService = inject(DonationService);
  private getSiteControlService = inject(GetSiteControlService);
  private navigationService = inject(NavigationService);
  private cookiePreferenceService = inject(CookiePreferenceService);
  private platformId = inject(PLATFORM_ID);
  private matomoTracker = inject(MatomoTracker);
  private router = inject(Router);
  private toast = inject(Toast);
  protected turnstileSiteKey = environment.turnstileSiteKey;
  protected turnstileWidgetVisible = signal(true);
  private viewportScroller = inject(ViewportScroller);

  isWidgetVisible = computed(() => this.cfService.isBlocked() || this.turnstileWidgetVisible());

  @ViewChild(BiggiveMainMenu) header: BiggiveMainMenu | undefined;

  protected browserSupportedMessage?: string;
  public isLoggedIn: boolean = false;

  public readonly donateUriPrefix = environment.donateUriPrefix;
  public readonly blogUriPrefix = environment.blogUriPrefix;

  public readonly experienceUriPrefix = environment.experienceUriPrefix;

  public isDataLoaded = false;

  protected readonly environment = environment;
  protected readonly flags = flags;
  protected readonly userHasExpressedCookiePreference$: Observable<boolean>;
  protected readonly existingCookiePreferences: Observable<AgreedToCookieTypes | undefined>;

  convertCookiePreferencesForDisplay(cookiePrefs: CookiePreferences): AgreedToCookieTypes {
    switch (true) {
      case cookiePrefs === undefined:
        return { analyticsAndTesting: false, thirdParty: false };
      case cookiePrefs.agreedToAll:
        return { analyticsAndTesting: true, thirdParty: true };
      default:
        return cookiePrefs.agreedToCookieTypes;
    }
  }

  public currentUrlWithoutHash$: Observable<URL>;

  public isPlatformBrowser: boolean;
  public someCampaignHasHomePageRedirect: WritableSignal<boolean> = signal(false);
  private loginStatusChangeSubscription: Subscription | undefined;
  protected showingDedicatedCookiePreferencesPage: boolean | undefined;
  private previousPath = '';

  constructor() {
    this.router.events.pipe(filter((e): e is Scroll => e instanceof Scroll)).subscribe((e) => {
      if (e.position) {
        // Backward/forward browser navigation: restore previous scroll position
        this.viewportScroller.scrollToPosition(e.position);
      } else if (e.anchor) {
        // Anchor navigation
        this.viewportScroller.scrollToAnchor(e.anchor);
      } else {
        const currentPath = e.routerEvent.url.split('?')[0];
        if (currentPath !== this.previousPath && this.previousPath !== '') {
          this.viewportScroller.scrollToPosition([0, 0]);
        }
        this.previousPath = currentPath;
      }
    });

    // Modern way to make this browser-only.
    afterNextRender(() => {
      window.onTurnstileSuccess = this.onTurnstileSuccess.bind(this);
      window.onTurnstileExpired = this.onTurnstileExpired.bind(this);
      window.onTurnstileError = this.onTurnstileError.bind(this);

      if (this.turnstileSiteKey) {
        const turnstileScript = document.createElement('script');
        turnstileScript.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js';
        turnstileScript.async = true;
        document.head.appendChild(turnstileScript);
      }
    });

    const navigationService = this.navigationService;
    const router = this.router;

    this.isPlatformBrowser = isPlatformBrowser(this.platformId);
    this.userHasExpressedCookiePreference$ = this.cookiePreferenceService.userHasExpressedCookiePreference();
    this.existingCookiePreferences = this.cookiePreferenceService
      .userOptInToSomeCookies()
      .pipe(map(this.convertCookiePreferencesForDisplay));

    navigationService.setPossibleRedirectSignal(this.someCampaignHasHomePageRedirect);

    effect(() => {
      if (this.cfService.isBlocked()) {
        this.toast.showError(
          'Security check required: please complete the verification in the bottom-right corner of your screen.',
          { minDurationMs: 4_000, maxDurationMs: 10_000 },
        );
      }
    });

    // https://www.amadousall.com/angular-routing-how-to-display-a-loading-indicator-when-navigating-between-routes/
    this.router.events.subscribe((event: RouterEvent) => {
      if (event instanceof NavigationEnd) {
        if (isPlatformBrowser(this.platformId)) {
          this.navigationService.saveNewUrl(event.urlAfterRedirects);

          this.showingDedicatedCookiePreferencesPage = event.url === '/cookie-preferences';
        }
      }
    });

    this.currentUrlWithoutHash$ = router.events.pipe(
      filter((event: RouterEvent) => event instanceof NavigationEnd),
      map((_event) => {
        const url = new URL(environment.donateUriPrefix + router.url);
        url.hash = '';
        return url;
      }),
    );
  }

  onTurnstileSuccess(_token: string) {
    console.log('onTurnstileSuccess starting');
    this.turnstileWidgetVisible.set(true);
    this.cfService.notifyPassed();

    console.log('onTurnstileSuccess scheduling');

    setTimeout(() => {
      console.log('onTurnstileSuccess delayed callback running');
      this.turnstileWidgetVisible.set(false);

      this.cdr.markForCheck();
    }, 1500);
  }

  onTurnstileExpired() {
    this.turnstileWidgetVisible.set(true);
  }

  onTurnstileError(errorCode?: string | number) {
    console.error('Turnstile challenge error:', errorCode);
    this.turnstileWidgetVisible.set(true);
    this.matomoTracker.trackEvent(
      'turnstile_error',
      'challenge_failed',
      errorCode !== undefined ? `Error code: ${errorCode}` : 'unknown',
    );
    this.toast.showError(
      errorCode
        ? `Security challenge failed (${errorCode}). Please reload the page or try another browser.`
        : 'Security challenge failed. Please reload the page or try another browser.',
    );
    this.cdr.markForCheck();
  }

  /**
   * Component library's `<biggive-button/>`, which is also part of composed components like
   * `<biggive-campaign-card/>`, emits this custom event on click. This lets us swap in the
   * smoother in-app Angular routing for internal links automatically, without complicating the
   * input to the buttons.
   */
  @HostListener('doButtonClick', ['$event']) onDoButtonClick(event: Event) {
    const customEvent = event as CustomEvent<{ url?: string; event?: Event }>;
    const url = customEvent.detail?.url;

    // Action buttons can emit without a destination URL.
    if (!url) {
      return;
    }

    if (url.startsWith(this.baseHref)) {
      customEvent.detail?.event?.preventDefault();
      void this.router.navigateByUrl(url.replace(this.baseHref, ''));
    } // Else fall back to normal link behaviour
  }

  /**
   * Avoid navigating from any no-op link with class `.no-op-link`, whether from components or this app.
   */
  @HostListener('click', ['$event']) onAnyClick(event: Event) {
    const path = event.composedPath();
    const hasNoOpLinkInPath = path.some((node) => node instanceof HTMLElement && node.classList.contains('no-op-link'));

    if (hasNoOpLinkInPath) {
      event.preventDefault();
    }
  }

  ngOnInit() {
    if (this.isPlatformBrowser) {
      // Show warning for users getting ES5 bundle (Tier 2: Legacy-Compatible browsers)
      // These browsers work but may have visual imperfections like Chrome 74
      const isUsingLegacyBundle = window.location.search.includes('legacy=1');
      const browserIsModern = supportedBrowsers.test(navigator.userAgent);

      if (isUsingLegacyBundle || !browserIsModern) {
        this.browserSupportedMessage = `This browser, ${capitalize(detect()?.name)} ${detect()?.version}, is older than Big Give fully supports, so some things may not work perfectly. If you have trouble, please try another browser.`;
      }

      this.cookiePreferenceService.userOptInToSomeCookies().subscribe((preferences: CookiePreferences) => {
        if (agreesToThirdParty(preferences)) {
          this.getSiteControlService.init();
        }

        if (agreesToAnalyticsAndTracking(preferences)) {
          this.matomoTracker.setCookieConsentGiven();
        }
      });
    }

    // This service needs to be injected app-wide and this line is here, because
    // we need to be sure the server-detected `COUNTY_CODE` InjectionToken is
    // always set up during the initial page load, regardless of whether the first
    // page the donor lands on makes wider use of DonationService or not.
    this.donationService.deriveDefaultCountry();

    this.loginStatusChangeSubscription = this.identityService.loginStatusChanged.subscribe({
      next: (isLoggedIn: boolean) => {
        this.isLoggedIn = isLoggedIn;
        // This double-checks the JWT and sets `isLoggedIn` again, but if event emitters' use is correct then
        // that's a no-op.
        this.updatePersonInfo();
        this.cdr.markForCheck();
      },
    });

    this.updatePersonInfo();

    function capitalize(str: string | undefined): string {
      if (str === undefined) {
        return '(Unknown)';
      }

      if (str.toLowerCase() === 'ios') {
        return 'iOS';
      }

      return str.charAt(0).toUpperCase() + str.slice(1);
    }
  }

  ngOnDestroy() {
    if (this.loginStatusChangeSubscription) {
      this.loginStatusChangeSubscription.unsubscribe();
    }
  }

  ngAfterViewInit() {
    /**
     * Server copy never has the menu open and doesn't have a DOM for Stencil to adjust.
     */
    if (isPlatformBrowser(this.platformId)) {
      this.setUpMenuCloseOnNavigation();
    }
  }

  @HostListener('cookieBannerAcceptAllSelected', ['$event'])
  onCookieBannerAcceptAllSelected(_event: Event) {
    this.cookiePreferenceService.agreeToAll();
  }

  @HostListener('logoutClicked', ['$event'])
  onLogoutClicked(_event: Event) {
    this.identityService.logout();
    void this.router.navigate(['']);
  }

  @HostListener('preferenceModalClosed', ['$event'])
  async onCookieBannerPreferenceModalClosed(_event: Event) {
    if (this.showingDedicatedCookiePreferencesPage) {
      await this.router.navigateByUrl('/');
    }
  }

  @HostListener('cookieBannerSavePreferencesSelected', ['$event'])
  onCookieBannerSavePreferencesSelected(event: Event) {
    const e = event as CustomEvent;
    this.cookiePreferenceService.storePreferences({ agreedToAll: false, agreedToCookieTypes: e.detail });
  }

  private updatePersonInfo() {
    this.isLoggedIn = this.identityService.probablyHaveLoggedInPerson();
    this.isDataLoaded = true;
  }

  private setUpMenuCloseOnNavigation() {
    const headerEl = this.header;
    this.router.events.pipe(filter((event: RouterEvent) => event instanceof NavigationStart)).subscribe(
      // we have seen TypeError: Cannot read properties of undefined (reading 'closeMobileMenuFromOutside'). So check headerEl is defined beofore reading the prop:
      () => headerEl && headerEl.closeMobileMenuFromOutside(),
    );
  }
}
