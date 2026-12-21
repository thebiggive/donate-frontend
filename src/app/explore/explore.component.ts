import { CurrencyPipe, DatePipe, isPlatformBrowser, ViewportScroller, AsyncPipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  AfterViewChecked,
  Component,
  HostListener,
  Input,
  makeStateKey,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  StateKey,
  TransferState,
  inject,
  InjectionToken,
  ChangeDetectorRef,
  ChangeDetectionStrategy,
  signal,
} from '@angular/core';
import { ActivatedRoute, NavigationEnd, NavigationStart, Router, RouterLink } from '@angular/router';
import {
  BiggiveTotalizer,
  BiggiveTotalizerTickerItem,
  BiggivePageSection,
  BiggiveHeadingBanner,
} from '@biggive/components-angular';
import { MatomoTracker } from 'ngx-matomo-client';
import { Subscription } from 'rxjs';

import { currencyPipeDigitsInfo } from '../../environments/common';
import { CampaignService, SearchQuery } from '../campaign.service';
import { CampaignGroupsService } from '../campaign-groups.service';
import { CampaignSummary, CampaignSummaryList } from '../campaign-summary.model';
import { PageMetaService } from '../page-meta.service';
import { SearchLocation, SearchService } from '../search.service';
import { HighlightCard } from '../highlight-cards/HighlightCard';
import { Fund } from '../fund.model';
import { NavigationService } from '../navigation.service';
import { FundService } from '../fund.service';
import { TimeLeftPipe } from '../time-left.pipe';
import { environment } from '../../environments/environment';
import { SESSION_STORAGE, StorageService } from 'ngx-webstorage-service';
import { logCampaignCalloutError } from '../logCampaignCalloutError';
import { MetaCampaign } from '../metaCampaign.model';
import { HighlightCardsComponent } from '../highlight-cards/highlight-cards.component';
import { OptimisedImagePipe } from '../optimised-image.pipe';
import { flags } from '../featureFlags';
import { Toast } from '../toast.service';
import { CampaignCardFilterGridComponent } from './campaign-card-filter-grid/campaign-card-filter-grid.component';
import { getHighlightedFeatures } from '../regions';
import { Feature, GeoJsonProperties, Geometry } from 'geojson';
import { CloudflareService } from '../cloudflare.service';
import { DonationService } from '../donation.service';

const openPipeToken = new InjectionToken<TimeLeftPipe>('timeLeftToOpenPipe');
const endPipeToken = new InjectionToken<TimeLeftPipe>('timeLeftToEndPipe');

@Component({
  selector: 'app-explore',
  templateUrl: './explore.component.html',
  styleUrl: 'explore.component.scss',
  providers: [
    CurrencyPipe,
    // TimeLeftPipes are stateful, so we need to use a separate pipe for each date.
    { provide: openPipeToken, useClass: TimeLeftPipe },
    { provide: endPipeToken, useClass: TimeLeftPipe },
    DatePipe,
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    BiggiveTotalizer,
    BiggiveTotalizerTickerItem,
    BiggivePageSection,
    HighlightCardsComponent,
    RouterLink,
    AsyncPipe,
    OptimisedImagePipe,
    BiggiveHeadingBanner,
    CampaignCardFilterGridComponent,
  ],
})
export class ExploreComponent implements AfterViewChecked, OnDestroy, OnInit {
  flags = flags;
  private campaignService = inject(CampaignService);
  protected cfService = inject(CloudflareService);
  private currencyPipe = inject(CurrencyPipe);
  private fundService = inject(FundService);
  private matomoTracker = inject(MatomoTracker);
  private navigationService = inject(NavigationService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private pageMeta = inject(PageMetaService);
  private scroller = inject(ViewportScroller);
  searchService = inject(SearchService);
  private platformId = inject(PLATFORM_ID);
  private state = inject(TransferState);
  private timeLeftToOpenPipe = inject<TimeLeftPipe>(openPipeToken);
  private timeLeftToEndPipe = inject<TimeLeftPipe>(endPipeToken);
  private sessionStorage = inject<StorageService>(SESSION_STORAGE);
  private changeDetectorRef = inject(ChangeDetectorRef);

  /**
   * This component is used both for pages about specific meta-campagins, and for the general 'explore' page.
   * This will be undefined in the latter case.
   */
  protected metaCampaign: MetaCampaign | undefined;

  individualCampaigns: CampaignSummary[] = [];
  loading = false; // Server render gets initial result set; set true when filters change.
  loadingMore = false;
  /** Whether any non-default search logic besides an order change has been applied. */
  searched = false;

  // Campaign ID may be passed instead
  @Input({ required: false }) private campaignSlug?: string;
  // Passed only on the fund-filtered view of this page.
  @Input({ required: false }) private fundSlug?: string;

  private offset = 0;
  private routeParamSubscription?: Subscription;
  private searchServiceSubscription?: Subscription;
  private readonly smallestSignificantScrollPx = 250;

  beneficiaryOptions: string[] = [];
  categoryOptions: string[] = [];
  locationOptions: string[] = [];
  // While only /explore may render the cards, all Explore component routes now provide the resolver for these. It's used
  // to determine whether the menu needs a `?noredirect`, via NavigationService.
  protected highlightCards!: HighlightCard[];

  public fund?: Fund;
  private readonly recentChildrenKey = `${environment.donateUriPrefix}/children/v5`; // Key is per-domain/env
  private readonly geoLocationPositionKey = `${environment.donateUriPrefix}/geo-location/v1`;
  public filterError = false;
  private readonly recentChildrenMaxMinutes = 10; // Maximum time in mins we'll keep using saved child campaigns

  public tickerItems: { label: string; figure: string }[] = [];
  private tickerUpdateTimer?: number;
  public tickerMainMessage?: string;
  private shouldAutoScroll?: boolean;

  private routeChangeListener?: Subscription;
  private autoScrollTimer: number | undefined; // State update setTimeout reference, for client side scroll to previous position.
  private lastFailedCampaignSearch?: { query: SearchQuery; clearExisting: boolean };
  protected fetchingLocation = false;
  protected location: SearchLocation | undefined;
  protected toaster = inject(Toast);

  /** country code of client, based on header from cloudfront */
  protected clientCountryCode: string | undefined;

  /** We're not really handling donations here but using DonationService as it has access to the clientCountryCode
   *  transferred from server in TransferState
   */
  protected donationService = inject(DonationService);

  protected readonly environment = environment;

  /**
   * Counts of how many results there are (including for pages not loaded) in each region of the UK.
   */
  protected locationCounts: { regionCode: string; numCampaigns: number }[] | undefined;

  protected searchResult = signal<undefined | CampaignSummaryList>(undefined);

  private http = inject(HttpClient);
  protected highlightAreas: Array<Feature<Geometry, GeoJsonProperties>> | undefined;
  protected searchError: string | undefined;

  ngOnDestroy() {
    if (isPlatformBrowser(this.platformId) && this.tickerUpdateTimer) {
      clearTimeout(this.tickerUpdateTimer);
    }

    this.routeParamSubscription?.unsubscribe();
    this.searchServiceSubscription?.unsubscribe();
    this.routeChangeListener?.unsubscribe();
  }

  protected get title() {
    if (!this.metaCampaign) {
      return 'Explore campaigns - Big Give';
    }

    if (!this.fund) {
      return this.metaCampaign?.title;
    }

    // Show fund name if applicable *and* there's no fund logo. If there's a logo
    // its content + alt text should do the equivalent job.
    return !this.fund.logoUri && this.fund.name
      ? `${this.metaCampaign.title}: ${this.fund.name}`
      : this.metaCampaign.title;
  }

  ngOnInit() {
    this.metaCampaign = this.route.snapshot.data['campaign'];

    this.listenForRouteChanges();

    this.setSecondaryPropsAndRun(this.metaCampaign);

    let fundKey: StateKey<Fund>;
    if (this.fundSlug && this.metaCampaign) {
      fundKey = makeStateKey<Fund>(`fund-${this.fundSlug}`);
      this.fund = this.state.get<Fund | undefined>(fundKey, undefined);
      if (this.fund) {
        this.setFundSpecificProps(this.fund, this.metaCampaign);
      }
    }

    this.beneficiaryOptions = CampaignGroupsService.getBeneficiaryNames();
    this.categoryOptions = CampaignGroupsService.getCategoryNames();
    this.locationOptions = CampaignGroupsService.getCountries();

    this.highlightCards = this.route.snapshot.data['highlights'];
    // Call for the main menu update side effect to possibly add `?noredirect`.
    void this.navigationService.getPotentialRedirectPathAndUpdateSignal(this.highlightCards);

    if (!this.fund && this.fundSlug && this.metaCampaign) {
      this.fundService.getOneBySlug(this.fundSlug).subscribe((fund) => {
        this.state.set<Fund>(fundKey, fund);
        this.fund = fund;
        if (this.fund) {
          this.setFundSpecificProps(this.fund, this.metaCampaign!);
        }
      });
    }
    if (this.metaCampaign) {
      this.setTickerParams(this.metaCampaign);
      this.setFallbackBanner(this.metaCampaign);
    }

    this.clientCountryCode = this.donationService.getDefaultCounty();
  }

  private setFundSpecificProps(fund: Fund, metaCampaign: MetaCampaign) {
    const formattedAmountRaised = this.currencyPipe.transform(
      fund.amountRaised,
      metaCampaign.currencyCode,
      'symbol',
      currencyPipeDigitsInfo,
    );

    if (formattedAmountRaised) {
      this.tickerMainMessage =
        formattedAmountRaised + ' raised' + (metaCampaign.currencyCode === 'GBP' ? ' inc. Gift Aid' : '');
    } else {
      console.error('Failed to format amount raised for fund: ' + fund.name);
    }

    const tickerItems = [];
    tickerItems.push({
      label: 'total match funds',
      figure: this.currencyPipe.transform(
        fund.totalForTicker,
        metaCampaign.currencyCode,
        'symbol',
        currencyPipeDigitsInfo,
      ) as string,
    });
    if (CampaignService.isOpenForDonations(metaCampaign)) {
      tickerItems.push({
        label: 'remaining',
        figure: this.timeLeftToEndPipe.transform(metaCampaign.endDate),
      });
    } else {
      tickerItems.push({
        label: 'days duration',
        figure: CampaignService.campaignDurationInDays(metaCampaign).toString(),
      });
    }
    this.tickerItems = tickerItems;

    this.setPageMetadata(metaCampaign);
  }

  private setSecondaryPropsAndRun(metaCampaign: MetaCampaign | undefined) {
    this.searchService.reset(this.defaultSort, true); // Needs `campaign` to determine sort order.
    this.loadQueryParamsAndRun();
    this.setPageMetadata(metaCampaign);
  }

  private setPageMetadata(metaCampaign?: MetaCampaign) {
    if (metaCampaign) {
      const noIndex = !metaCampaign.shouldBeIndexed;
      this.pageMeta.setCommon(
        this.title,
        metaCampaign.summary || 'A match funded campaign with Big Give',
        metaCampaign.banner?.uri ?? metaCampaign.bannerUri,
        noIndex,
      );
    } else {
      this.pageMeta.setCommon(
        this.title,
        'Big Give – discover campaigns and donate',
        '/assets/images/social-banner.png',
      );
    }
  }

  ngAfterViewChecked() {
    if (isPlatformBrowser(this.platformId) && this.shouldAutoScroll) {
      // Update scroll to previous position in this scenario, unless the donor scrolls in the first 1s themselves and we turn off `shouldAutoScroll`.
      this.updateScroll(this.navigationService.getLastScrollY());
    }
  }

  private updateScroll(scrollY: number | undefined) {
    if (isPlatformBrowser(this.platformId) && scrollY && !this.autoScrollTimer) {
      // We need to allow enough time for the card layout to be in place. Firefox & Chrome both seemed to consistently
      // use a too-low Y position when lots of cards were shown and we didn't have a delay, both with `scrollToAnchor()`
      // and manual calculation + `scrollToPosition()`.

      this.autoScrollTimer = window.setTimeout(() => {
        if (this.shouldAutoScroll) {
          this.scroller.scrollToPosition([0, scrollY]);
          this.autoScrollTimer = undefined;
        }
      }, 1000);
    }
  }

  onDoSearchAndFilterUpdate(event: {
    searchText: string | null;
    sortBy: string | null;
    filterTheme?: string | null | undefined;
    filterCategory?: string | null | undefined;
    filterBeneficiary?: string | null | undefined;
    filterLocation: string | null;
    filterUKRegion?: string | null;
  }) {
    const result = this.searchService.doSearchAndFilterAndSort(event, this.defaultSort);

    if (!result.ok) {
      this.toaster.showError(result.userErrorMessage);
      this.searchError = result.userErrorMessage;
    } else {
      delete this.searchError;
    }
  }

  @HostListener('doCardGeneralClick', ['$event'])
  async onDoCardGeneralClick(event: Event) {
    const customEvent = event as CustomEvent;
    await this.router.navigateByUrl(customEvent.detail.url);
  }

  /**
   * If we've filled the viewport plus a reasonable buffer, trigger a search with an increased offset.
   */
  more() {
    if (this.loading || this.loadingMore) {
      return;
    }

    const cardsPerRow = window.innerWidth < 600 ? 1 : window.innerWidth < 968 ? 2 : 3;
    const safeNumberOfRows = 2 + (500 + window.scrollY) / 450; // Allow 500px for top stuff; 450px per card row; 2 spare rows
    const safeNumberToLoad = cardsPerRow * safeNumberOfRows;
    if (this.individualCampaigns.length < safeNumberToLoad) {
      this.loadMoreForCurrentSearch();
    }
  }

  async onScroll() {
    const scrollPositionY = this.scroller.getScrollPosition()[1];
    if (scrollPositionY < this.smallestSignificantScrollPx) {
      // On return with internal app nav, automatic position seems to be [0,59]
      // or so as of Nov '22. So we want only larger scrolls to be picked up as
      // donor intervention and to turn off auto-scroll + trigger loading of
      // additional campaigns.
      return;
    }

    this.shouldAutoScroll = false;

    if (this.moreMightExist()) {
      this.more();
    }
  }

  clear(event: Event) {
    event.preventDefault();
    this.searchService.reset(this.defaultSort, false);
  }

  private moreMightExist(): boolean {
    return this.individualCampaigns.length === CampaignService.perPage + this.offset;
  }

  private loadMoreForCurrentSearch() {
    this.offset += CampaignService.perPage;
    this.loadingMore = true;
    const query = this.campaignService.buildQuery({
      selected: this.searchService.selected,
      offset: this.offset,
      campaignSlug: this.campaignSlug,
      fundSlug: this.fundSlug,
      geoLocationPosition: this.location,
    });

    this.doCampaignSearch(query as SearchQuery, false);
  }

  /**
   * Also saves results for imminent future navigation to the same meta-campaign + filters.
   */
  private doCampaignSearch(query: SearchQuery, clearExisting: boolean) {
    if (!this.environment.productionLike) {
      console.log('will call campaignService.search with query', query);
    }

    this.campaignService.search(query as SearchQuery).subscribe({
      next: async (result: CampaignSummaryList) => {
        this.lastFailedCampaignSearch = undefined;
        this.filterError = false;
        this.individualCampaigns = clearExisting
          ? result.campaignSummaries
          : [...this.individualCampaigns, ...result.campaignSummaries];
        this.locationCounts = result.locationCounts;
        this.searchResult.set(result);

        this.loading = false;
        this.loadingMore = false;

        if (clearExisting) {
          this.highlightAreas = await getHighlightedFeatures(
            // the change here shouldn't be necassary now that we separately add a GeoJSON based on the childRegions
            // to the map inside campaign-card-filter-grid component, but in manual testing it seems to be required
            // otherwise I don't see the child regions at all. Not sure why yet.
            [
              ...(this.searchService.selected['ukRegion']
                ? [this.searchService.selected['ukRegion']]
                : this.locationCounts?.map((count) => count.regionCode) || []),
            ],
            this.http,
          );
        }

        this.changeDetectorRef.detectChanges();

        if (isPlatformBrowser(this.platformId)) {
          // Save children so we can go 'back' here in the browser and maintain scroll position.
          // Only an exact query match should reinstate the same child campaigns on load.
          const recentChildrenData = {
            query: this.normaliseQueryForRecentChildrenComparison(query, this.location),
            offset: this.offset,
            children: this.individualCampaigns,
            highlightAreas: this.highlightAreas,
            locationCounts: this.locationCounts,
            UKFilterRegions: this.searchResult()?.UKFilterRegions,
            childRegions: this.searchResult()?.childRegions,
            siblingRegions: this.searchResult()?.siblingRegions,
            parentRegion: this.searchResult()?.parentRegion,
            parentRegionName: this.searchResult()?.parentRegion?.name,
            countries: this.searchResult()?.countries,
            themes: this.searchResult()?.themes,
            time: Date.now(), // ms
          };

          this.sessionStorage.set(this.recentChildrenKey, recentChildrenData);
        }
      },
      error: (error) => {
        if (this.location) {
          // the error may be because Find That Postcode says they are more than 10km away from any known UK postcode,
          // which assuming they're not in the middle of a moor or something probably means they're outside the UK. Shouldn't
          // happen because we try not to show the "Near me" button if the proxy detects that they're outside the UK
          // but it is possible. Definitely possible to cause this to happen if you use a browser plugin to spoof a location outside the UK.
          this.toaster.showError(
            'Sorry, precise location search is only supported for locations in the United Kingdom - it looks like you are connected from another ' +
              'country. To find campaigns for your country select the "Filter" button and choose from the Location drop-down',
          );

          this.location = undefined;
          this.clearSavedGeoLocationPosition();
          this.searchService.reset(this.defaultSort, false);
          this.loadQueryParamsAndRun();
        }

        this.lastFailedCampaignSearch = { query, clearExisting };
        logCampaignCalloutError(
          isPlatformBrowser(this.platformId),
          `ExploreComponent.doCampaignSearch: ${error?.message ?? error ?? 'Unknown error'}`,
          undefined,
          this.matomoTracker,
        );
        this.filterError = true;
        this.loading = false;
        this.loadingMore = false;
      },
    });
  }

  retryCampaignSearch(event: Event) {
    event.preventDefault();
    const lastFailedSearch = this.lastFailedCampaignSearch;
    if (!lastFailedSearch) {
      return;
    }

    this.matomoTracker.trackEvent('search', 'retry_search_clicked');
    this.filterError = false;
    this.loading = true;
    this.loadingMore = false;
    this.doCampaignSearch(lastFailedSearch.query, lastFailedSearch.clearExisting);
  }

  private normaliseQueryForRecentChildrenComparison(query: SearchQuery, location: SearchLocation | undefined): string {
    const queryCopy: Record<string, unknown> = { ...query };
    delete queryCopy.offset;
    if (location) {
      queryCopy.geoLocationPosition = {
        latitude: location.coords.latitude,
        longitude: location.coords.longitude,
      };
    }

    return JSON.stringify(queryCopy); // We don't want to get into object key / true equality comparisons, so just JSON it.
  }

  private run() {
    this.searched = this.searchService.nonDefaultsActive;

    this.offset = 0;
    const query = this.campaignService.buildQuery({
      selected: this.searchService.selected,
      offset: 0,
      campaignSlug: this.campaignSlug,
      fundSlug: this.fundSlug,
      geoLocationPosition: this.location,
    });
    this.loading = true;
    this.loadingMore = false;

    if (!isPlatformBrowser(this.platformId)) {
      // Server renders don't need the scroll restoration help
      this.doCampaignSearch(query as SearchQuery, true); // Clear existing children, though there _should_ be none on server
      return;
    }

    const recentChildrenData = this.sessionStorage.get(this.recentChildrenKey);
    // Only an exact query match should reinstate the same child campaigns on load.
    if (
      recentChildrenData &&
      recentChildrenData.time > Date.now() - 60000 * this.recentChildrenMaxMinutes &&
      recentChildrenData.query === this.normaliseQueryForRecentChildrenComparison(query as SearchQuery, this.location)
    ) {
      this.individualCampaigns = recentChildrenData.children;
      // We need to separately reinstate the offset, while excluding it from the normalised query params
      // we use for equality comparison, so that moreMightExist() and therefore scrolling to load more
      // campaigns still works after we reinstate the existing children.
      this.offset = recentChildrenData.offset;
      this.highlightAreas = recentChildrenData.highlightAreas;
      this.locationCounts = recentChildrenData.locationCounts;
      this.searchResult.set(recentChildrenData);

      // Auto scrolling without a significant extra wait only works when
      // the child campaigns were quickly loaded from local state from
      // a recent page view.
      if (this.navigationService.getLastScrollY() >= this.smallestSignificantScrollPx) {
        this.shouldAutoScroll = true;
      }

      this.loading = false;

      return;
    }
    // Else need to load children newly in browser.
    this.doCampaignSearch(query as SearchQuery, true); // Clear existing children
  }

  /**
   * Get any query params from the requested URL.
   */
  private loadQueryParamsAndRun() {
    this.routeParamSubscription = this.route.queryParams.subscribe((params) => {
      this.searchService.loadQueryParams(params, this.defaultSort);
      if (this.searchService.hasGeoLocationSet()) {
        const inMemoryPosition = this.searchService.geoLocationPosition;
        this.location = this.isValidGeoLocationPosition(inMemoryPosition)
          ? inMemoryPosition
          : this.getGeoLocationPositionFromSession();
        this.searchService.geoLocationPosition = this.location;

        if (!this.location) {
          // A copied/stale Near me URL may not have session data. Do not run or restore a location search without coordinates.
          const queryParamsWithoutLocation = { ...params };
          delete queryParamsWithoutLocation['filterByLatLong'];
          delete queryParamsWithoutLocation['r'];
          if (queryParamsWithoutLocation['sortField'] === 'location') {
            delete queryParamsWithoutLocation['sortField'];
          }
          this.searchService.loadQueryParams(queryParamsWithoutLocation, this.defaultSort);
          this.setQueryParams();
        }
      } else {
        this.location = undefined;
      }
      this.run();
    });

    this.searchServiceSubscription = this.searchService.changed.subscribe((interactive: boolean) => {
      if (!interactive) {
        return;
      }

      this.setQueryParams(); // Trigger a route change which in turn causes a `run()`.
    });
  }

  /**
   * Update the browser's query params when a sort or filter is applied.
   */
  private setQueryParams() {
    const nextQueryParams = this.searchService.getQueryParams(this.defaultSort, this.location); //
    if (JSON.stringify(this.route.snapshot.queryParams) === JSON.stringify(nextQueryParams)) {
      // Don't navigate at all if no change in query params. This saves us from inconsistencies
      // later such as scroll adjustment kicking in only when the router params actually changed,
      // and saves giving the browser needless work to do.
      return;
    }

    void this.router.navigate([], { queryParams: nextQueryParams });
  }

  private listenForRouteChanges() {
    this.routeChangeListener = this.router.events.subscribe((event) => {
      if (event instanceof NavigationStart) {
        const scrollPositionY = this.scroller.getScrollPosition()[1];
        this.navigationService.saveLastScrollY(scrollPositionY);

        if (isPlatformBrowser(this.platformId) && this.autoScrollTimer) {
          window.clearTimeout(this.autoScrollTimer);
          this.autoScrollTimer = undefined;
        }
      }

      if (event instanceof NavigationEnd && event.url === '/') {
        this.searchService.reset(this.defaultSort, false);
        this.run();
      }
    });
  }

  /**
   * Default sort when not in relevance mode because there's a search term, or location mode having used geolocate/map.
   */
  get defaultSort(): 'amountRaised' | 'matchFundsRemaining' {
    const isCompletedMetaCampaign = this.metaCampaign && new Date(this.metaCampaign.endDate) < new Date();

    return isCompletedMetaCampaign ? 'amountRaised' : 'matchFundsRemaining';
  }

  private setTickerParams(metaCampaign: MetaCampaign) {
    // Does not necessarily imply 0 raised. We occasionally open child campaigns before their parents, so it
    // is possible for the parent `campaign` here to raise more than 0 before it formally opens.
    const campaignInFuture = CampaignService.isInFuture(metaCampaign);

    const campaignOpen = CampaignService.isOpenForDonations(metaCampaign);
    if (!this.fund) {
      if (!campaignInFuture) {
        const showGiftAid = metaCampaign.currencyCode === 'GBP' && metaCampaign.amountRaised > 0;
        const formattedAmountRaised = this.currencyPipe.transform(
          metaCampaign.amountRaised,
          metaCampaign.currencyCode,
          'symbol',
          currencyPipeDigitsInfo,
        );

        if (formattedAmountRaised) {
          this.tickerMainMessage = formattedAmountRaised + ' raised' + (showGiftAid ? ' inc. Gift Aid' : '');
        } else {
          console.error('Formatted amount raised is undefined for campaign:', metaCampaign);
        }
      } else {
        this.tickerMainMessage = 'Opens in ' + this.timeLeftToOpenPipe.transform(metaCampaign.startDate);
      }
    }

    const tickerItems = [];

    if (!this.fundSlug) {
      if (campaignOpen) {
        tickerItems.push(
          ...[
            {
              label: 'remaining',
              figure: this.timeLeftToEndPipe.transform(metaCampaign.endDate),
            },
            {
              label: 'match funds remaining',
              figure: this.currencyPipe.transform(
                metaCampaign.matchFundsRemaining,
                metaCampaign.currencyCode,
                'symbol',
                currencyPipeDigitsInfo,
              ) as string,
            },
          ],
        );
      } else {
        tickerItems.push({
          label: 'days duration',
          figure: CampaignService.campaignDurationInDays(metaCampaign).toString(),
        });
      }

      if (metaCampaign.campaignCount && metaCampaign.campaignCount > 1) {
        tickerItems.push({
          label: 'participating charities',
          figure: metaCampaign.campaignCount.toLocaleString(),
        });
      }

      if (metaCampaign.donationCount > 0) {
        tickerItems.push({
          label: 'donations',
          figure: metaCampaign.donationCount.toLocaleString(),
        });
      }

      tickerItems.push({
        label: 'total match funds',
        figure: this.currencyPipe.transform(
          metaCampaign.matchFundsTotal,
          metaCampaign.currencyCode,
          'symbol',
          currencyPipeDigitsInfo,
        ) as string,
      });
    }

    // Just update the public property once.
    if (!this.fundSlug) {
      this.tickerItems = tickerItems;
    }

    this.changeDetectorRef.markForCheck();

    if (this.tickerUpdateTimer) {
      window.clearTimeout(this.tickerUpdateTimer);
    }

    // Load data just once, but refresh e.g. time left to launch summary once
    // per second.
    if (isPlatformBrowser(this.platformId) && !this.fundSlug) {
      this.tickerUpdateTimer = window.setTimeout(() => {
        this.setTickerParams(metaCampaign);
      }, 1000);
    }
  }

  protected searchByGeoLocation() {
    this.fetchingLocation = true;
    navigator.geolocation.getCurrentPosition(
      (position: GeolocationPosition) => {
        this.fetchingLocation = false;
        this.location = position;
        this.searchService.geoLocationPosition = position;
        if (isPlatformBrowser(this.platformId)) {
          this.sessionStorage.set(this.geoLocationPositionKey, {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
          });
        }
        this.searchService.selected['country'] = 'United Kingdom'; // we only support GeoLocations in UK
        this.searchService.sort('location');
        const roundedLat = position.coords.latitude.toFixed(2);
        const roundedLong = position.coords.longitude.toFixed(2);
        this.matomoTracker.trackEvent('search', 'geolocation_search_success', `${roundedLat},${roundedLong}`);
        this.changeDetectorRef.markForCheck();
      },
      (error: GeolocationPositionError) => {
        this.fetchingLocation = false;
        this.matomoTracker.trackEvent('search', 'geolocation_search_error', error.message);
        this.toaster.showError('Error getting your location: ' + error.message);
        this.changeDetectorRef.markForCheck();
        // todo - if the use denies the prompt show them a message explaining how they can manaully give the permission from their browser,
        // as the browser refuse to prompt them more than once, so them just clicking the button and running searchByLocation again won't work.
      },
    );
  }

  /** Some metacamaigns are missing banners - think this may be a bug in our SF code, but its cheaper to do a deploy
   * of a quick fix here.
   */
  private setFallbackBanner(metaCampaign: MetaCampaign) {
    if (metaCampaign.banner?.uri ?? metaCampaign.bannerUri) {
      return;
    }

    switch (this.campaignSlug) {
      case 'women-and-girls-2026':
        metaCampaign.bannerUri = '/assets/images/banners/WGMF26.jpg';
        break;
      case 'venezuela-earthquake-appeal-2026':
        metaCampaign.bannerUri = '/assets/images/banners/DEC2026.png';
        break;
      default:
      // no-op
    }
  }

  protected clearGeoLocation() {
    this.matomoTracker.trackEvent('search', 'clear_geolocation');
    this.location = undefined;
    this.clearSavedGeoLocationPosition();
    delete this.searchService.selected['filterByLatLong'];
    this.searchService.selected['country'] = '';
    this.searchService.selected['ukRegion'] = '';
    this.searchService.sort(this.defaultSort);
  }

  private getGeoLocationPositionFromSession(): SearchLocation | undefined {
    if (!isPlatformBrowser(this.platformId)) {
      return undefined;
    }

    const savedLocation = this.sessionStorage.get(this.geoLocationPositionKey) as
      | { latitude?: unknown; longitude?: unknown }
      | null
      | undefined;
    if (savedLocation === undefined) {
      return undefined;
    }

    if (savedLocation === null || typeof savedLocation !== 'object') {
      this.sessionStorage.remove(this.geoLocationPositionKey);
      return undefined;
    }

    const position = {
      coords: {
        latitude: savedLocation.latitude as number,
        longitude: savedLocation.longitude as number,
      },
    };

    if (this.isValidGeoLocationPosition(position)) {
      return position;
    }

    this.sessionStorage.remove(this.geoLocationPositionKey);
    return undefined;
  }

  private isValidGeoLocationPosition(position: unknown): position is SearchLocation {
    if (typeof position !== 'object' || position === null || !('coords' in position)) {
      return false;
    }

    const coords = (position as SearchLocation).coords;
    return (
      typeof coords?.latitude === 'number' &&
      Number.isFinite(coords.latitude) &&
      coords.latitude >= -90 &&
      coords.latitude <= 90 &&
      typeof coords.longitude === 'number' &&
      Number.isFinite(coords.longitude) &&
      coords.longitude >= -180 &&
      coords.longitude <= 180
    );
  }

  private clearSavedGeoLocationPosition() {
    this.searchService.geoLocationPosition = undefined;
    if (isPlatformBrowser(this.platformId)) {
      this.sessionStorage.remove(this.geoLocationPositionKey);
    }
  }
}
