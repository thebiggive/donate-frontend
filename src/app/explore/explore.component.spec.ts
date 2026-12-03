import { AsyncPipe } from '@angular/common';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule } from '@angular/forms';
import { MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, ActivatedRouteSnapshot, Router, RouterModule } from '@angular/router';
import { InfiniteScrollDirective } from 'ngx-infinite-scroll';
import { MatomoTracker } from 'ngx-matomo-client';
import { provideMatomoTesting } from 'ngx-matomo-client/testing';
import { InMemoryStorageService } from 'ngx-webstorage-service';
import { BehaviorSubject, NEVER, of, throwError } from 'rxjs';

import { ExploreComponent } from './explore.component';
import { provideHttpClient } from '@angular/common/http';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { Campaign } from '../campaign.model';
import { CampaignService } from '../campaign.service';
import { CampaignSummary } from '../campaign-summary.model';
import { TBG_DONATE_STORAGE } from '../donation.service';

describe('ExploreComponent', () => {
  let component: ExploreComponent;
  let fixture: ComponentFixture<ExploreComponent>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      declarations: [],
      imports: [
        AsyncPipe,
        InfiniteScrollDirective,
        MatDialogModule,
        MatIconModule,
        MatInputModule,
        MatProgressSpinnerModule,
        MatSelectModule,
        ReactiveFormsModule,
        RouterModule.forRoot([
          {
            path: 'search',
            component: ExploreComponent,
          },
        ]),
      ],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: {
              data: {
                highlights: [],
              },
            },
            queryParams: of({}), // Let `loadQueryParamsAndRun()` subscribe without crashing.
          },
        },
        provideHttpClient(),
        provideHttpClientTesting(),
        provideMatomoTesting({ disabled: true }),
        InMemoryStorageService,
        { provide: TBG_DONATE_STORAGE, useExisting: InMemoryStorageService },
      ],
    });
  });

  it('should create', () => {
    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    expect(component).toBeTruthy();
  });

  it('should show amount without Gift Aid for open campaign that raised nothing', () => {
    const campaign: Campaign = {
      id: '42',
      title: 'Some Campaign',
      amountRaised: 0,
      currencyCode: 'GBP',
      startDate: new Date().toISOString(),
    } as Campaign;
    const sut = makeComponentWithCampaign(campaign);
    sut.ngOnInit();
    expect(sut.tickerMainMessage).toBe('£0 raised');
  });

  it('should show amount with Gift Aid for open campaign that raised something', () => {
    const campaign: Campaign = {
      id: '42',
      title: 'Some Campaign',
      amountRaised: 1,
      currencyCode: 'GBP',
      startDate: new Date().toISOString(),
    } as Campaign;
    const sut = makeComponentWithCampaign(campaign);
    sut.ngOnInit();
    expect(sut.tickerMainMessage).toBe('£1 raised inc. Gift Aid');
  });

  it('should show something time to open for a campaign that opens tomorrow', () => {
    const dayAftertommorow = new Date(); // we don't use tommorrow because behaviour is inconsistent between 23 hours and 1 day.

    dayAftertommorow.setDate(dayAftertommorow.getDate() + 2);
    dayAftertommorow.setHours(dayAftertommorow.getHours() + 1);
    const campaign: Campaign = {
      id: '42',
      title: 'Some Campaign',
      amountRaised: 1,
      currencyCode: 'GBP',
      startDate: dayAftertommorow.toISOString(),
    } as Campaign;
    const sut = makeComponentWithCampaign(campaign);
    sut.ngOnInit();
    expect(sut.tickerMainMessage).toBe('Opens in 2 days');
  });

  it('should switch sort to location and store position when searchByGeoLocation succeeds', () => {
    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const tracker = TestBed.inject(MatomoTracker);
    const trackEventSpy = spyOn(tracker, 'trackEvent');
    const dummyPosition = {
      coords: { latitude: 51.5432, longitude: -0.1234 },
    } as GeolocationPosition;

    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake((success: PositionCallback) => {
      success(dummyPosition);
    });

    const sortSpy = spyOn(component.searchService, 'sort').and.callThrough();

    const componentAccessor = component as unknown as {
      searchByGeoLocation: () => void;
      location: GeolocationPosition | undefined;
      fetchingLocation: boolean;
    };

    componentAccessor.searchByGeoLocation();

    expect(componentAccessor.location).toBe(dummyPosition);
    expect(componentAccessor.fetchingLocation).toBeFalse();
    expect(sortSpy).toHaveBeenCalledWith('location');
    expect(component.searchService.selected['sortField']).toBe('location');
    expect(component.searchService.selectedSortLabel).toBe('Closest');
    expect(component.searchService.geoLocationPosition).toBe(dummyPosition);
    expect(trackEventSpy).toHaveBeenCalledWith('search', 'geolocation_search_success', '51.54,-0.12');
  });

  it('should restore the Near me position when the explore component is recreated', () => {
    const position = {
      coords: { latitude: 51.5432, longitude: -0.1234 },
    } as GeolocationPosition;
    const route = {
      snapshot: {
        data: { highlights: [] },
        queryParams: { filterByLatLong: 'true' },
      },
      queryParams: of({ filterByLatLong: 'true' }),
    } as unknown as ActivatedRoute;
    TestBed.overrideProvider(ActivatedRoute, { useValue: route });

    const campaignService = TestBed.inject(CampaignService);
    const buildQuerySpy = spyOn(campaignService, 'buildQuery').and.callThrough();
    spyOn(campaignService, 'search').and.returnValue(NEVER);
    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake((success: PositionCallback) => {
      success(position);
    });

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const componentAccessor = component as unknown as { searchByGeoLocation: () => void };
    componentAccessor.searchByGeoLocation();
    fixture.destroy();
    component.searchService.geoLocationPosition = undefined;

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    const restoredComponent = component as unknown as {
      location: { coords: { latitude: number; longitude: number } } | undefined;
    };
    expect(restoredComponent.location?.coords).toEqual({
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    });
    expect(buildQuerySpy.calls.mostRecent().args[0].geoLocationPosition?.coords).toEqual(position.coords);
  });

  it('should restore regional results only when the cached coordinates match', () => {
    const campaignService = TestBed.inject(CampaignService);
    const searchSpy = spyOn(campaignService, 'search').and.returnValue(NEVER);

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const componentAccessor = component as unknown as {
      location: GeolocationPosition | undefined;
      recentChildrenKey: string;
      run: () => void;
      searchResult: () => { UKFilterRegions?: { name: string }[] } | undefined;
      normaliseQueryForRecentChildrenComparison: (
        query: ReturnType<CampaignService['buildQuery']>,
        location: GeolocationPosition,
      ) => string;
      sessionStorage: { get: (key: string) => unknown; set: (key: string, value: unknown) => void };
    };
    const position = { coords: { latitude: 51.5432, longitude: -0.1234 } } as GeolocationPosition;
    const otherPosition = { coords: { latitude: 52.5432, longitude: -0.1234 } } as GeolocationPosition;
    component.searchService.loadQueryParams(
      { filterByLatLong: 'true', r: '0.5', sortField: 'location' },
      component.defaultSort,
    );
    component.searchService.geoLocationPosition = position;
    componentAccessor.location = position;

    const query = campaignService.buildQuery({
      selected: component.searchService.selected,
      offset: 0,
      campaignSlug: undefined,
      fundSlug: undefined,
      geoLocationPosition: position,
    });
    const cachedCampaigns = [{ id: 'cached-campaign' } as unknown as CampaignSummary];
    const recentChildrenData = {
      time: Date.now(),
      query: componentAccessor.normaliseQueryForRecentChildrenComparison(query, position),
      offset: 0,
      children: cachedCampaigns,
      highlightAreas: [],
      locationCounts: [],
      UKFilterRegions: [
        { code: 'E10000012', name: 'Essex' },
        { code: 'E12000006', name: 'East of England' },
      ],
      childRegions: [],
      siblingRegions: [],
      parentRegion: undefined,
      countries: [],
      themes: [],
    };
    componentAccessor.sessionStorage.set(componentAccessor.recentChildrenKey, recentChildrenData);

    componentAccessor.run();

    expect(searchSpy).not.toHaveBeenCalled();
    expect(component.individualCampaigns).toEqual(cachedCampaigns);
    expect(componentAccessor.searchResult()?.UKFilterRegions?.map((region) => region.name)).toEqual([
      'Essex',
      'East of England',
    ]);

    componentAccessor.sessionStorage.set(componentAccessor.recentChildrenKey, {
      ...recentChildrenData,
      query: componentAccessor.normaliseQueryForRecentChildrenComparison(query, otherPosition),
    });
    componentAccessor.run();

    expect(searchSpy).toHaveBeenCalled();
  });

  it('should clear position and revert sort to default when clearGeoLocation is called', () => {
    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const tracker = TestBed.inject(MatomoTracker);
    const trackEventSpy = spyOn(tracker, 'trackEvent');
    const componentAccessor = component as unknown as {
      clearGeoLocation: () => void;
      location: GeolocationPosition | undefined;
    };
    componentAccessor.location = {
      coords: { latitude: 51.5, longitude: -0.1 },
    } as GeolocationPosition;
    component.searchService.geoLocationPosition = componentAccessor.location;
    component.searchService.sort('location');

    componentAccessor.clearGeoLocation();

    expect(componentAccessor.location).toBeUndefined();
    expect(component.searchService.geoLocationPosition).toBeUndefined();
    expect(component.searchService.selected['sortField']).toBe(component.defaultSort);
    expect(trackEventSpy).toHaveBeenCalledWith('search', 'clear_geolocation');
  });

  it('should not restore a saved position when the route has no Near me flag', () => {
    const position = {
      coords: { latitude: 51.5432, longitude: -0.1234 },
    } as GeolocationPosition;
    const queryParams = new BehaviorSubject<{ filterByLatLong?: string }>({ filterByLatLong: 'true' });
    const route = {
      snapshot: {
        data: { highlights: [] },
        queryParams: { filterByLatLong: 'true' },
      },
      queryParams,
    } as unknown as ActivatedRoute;
    TestBed.overrideProvider(ActivatedRoute, { useValue: route });

    const campaignService = TestBed.inject(CampaignService);
    spyOn(campaignService, 'search').and.returnValue(NEVER);
    spyOn(navigator.geolocation, 'getCurrentPosition').and.callFake((success: PositionCallback) => {
      success(position);
    });

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const componentAccessor = component as unknown as { searchByGeoLocation: () => void };
    componentAccessor.searchByGeoLocation();
    fixture.destroy();

    queryParams.next({});
    route.snapshot.queryParams = {};

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();

    const restoredComponent = component as unknown as { location: GeolocationPosition | undefined };
    expect(restoredComponent.location).toBeUndefined();
    expect(component.searchService.geoLocationPosition).toBe(position);
  });

  it('should clear the saved position when a location search fails', () => {
    const route = {
      snapshot: { data: { highlights: [] }, queryParams: {} },
      queryParams: NEVER,
    } as unknown as ActivatedRoute;
    TestBed.overrideProvider(ActivatedRoute, { useValue: route });

    const campaignService = TestBed.inject(CampaignService);
    spyOn(campaignService, 'search').and.returnValue(throwError(() => new Error('Location search failed')));

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const position = {
      coords: { latitude: 51.5432, longitude: -0.1234 },
    } as GeolocationPosition;
    const componentAccessor = component as unknown as {
      doCampaignSearch: (query: Parameters<CampaignService['search']>[0], clearExisting: boolean) => void;
      location: GeolocationPosition | undefined;
    };
    componentAccessor.location = position;
    component.searchService.geoLocationPosition = position;

    componentAccessor.doCampaignSearch({} as Parameters<CampaignService['search']>[0], true);

    expect(componentAccessor.location).toBeUndefined();
    expect(component.searchService.geoLocationPosition).toBeUndefined();
  });

  it('should ignore malformed session coordinates and avoid a coordinate-less Near me search', () => {
    const route = {
      snapshot: {
        data: { highlights: [] },
        queryParams: { filterByLatLong: 'true', r: '0.5', sortField: 'location' },
      },
      queryParams: of({ filterByLatLong: 'true', r: '0.5', sortField: 'location' }),
    } as unknown as ActivatedRoute;
    TestBed.overrideProvider(ActivatedRoute, { useValue: route });

    const campaignService = TestBed.inject(CampaignService);
    const buildQuerySpy = spyOn(campaignService, 'buildQuery').and.callThrough();
    const searchSpy = spyOn(campaignService, 'search').and.returnValue(NEVER);
    const router = TestBed.inject(Router);
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const componentAccessor = component as unknown as {
      geoLocationPositionKey: string;
      sessionStorage: { get: (key: string) => unknown; set: (key: string, value: unknown) => void };
    };
    componentAccessor.sessionStorage.set(componentAccessor.geoLocationPositionKey, {
      latitude: '51.5',
      longitude: -0.1,
    });
    fixture.detectChanges();

    expect(component.searchService.geoLocationPosition).toBeUndefined();
    expect(buildQuerySpy.calls.mostRecent().args[0].geoLocationPosition).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(buildQuerySpy.calls.mostRecent().args[0].selected, 'filterByLatLong'),
    ).toBeFalse();
    expect(searchSpy).toHaveBeenCalled();
    expect(navigateSpy).toHaveBeenCalled();
    expect(componentAccessor.sessionStorage.get(componentAccessor.geoLocationPositionKey)).toBeUndefined();
  });

  it('should avoid a coordinate-less Near me search when session coordinates are missing', () => {
    const queryParams = { filterByLatLong: 'true', r: '0.5', sortField: 'location' };
    const route = {
      snapshot: { data: { highlights: [] }, queryParams },
      queryParams: of(queryParams),
    } as unknown as ActivatedRoute;
    TestBed.overrideProvider(ActivatedRoute, { useValue: route });

    const campaignService = TestBed.inject(CampaignService);
    const buildQuerySpy = spyOn(campaignService, 'buildQuery').and.callThrough();
    const searchSpy = spyOn(campaignService, 'search').and.returnValue(NEVER);
    const router = TestBed.inject(Router);
    const navigateSpy = spyOn(router, 'navigate').and.returnValue(Promise.resolve(true));

    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const componentAccessor = component as unknown as {
      geoLocationPositionKey: string;
      sessionStorage: { remove: (key: string) => void };
    };
    componentAccessor.sessionStorage.remove(componentAccessor.geoLocationPositionKey);
    component.searchService.geoLocationPosition = undefined;
    fixture.detectChanges();

    expect(buildQuerySpy.calls.mostRecent().args[0].geoLocationPosition).toBeUndefined();
    expect(
      Object.prototype.hasOwnProperty.call(buildQuerySpy.calls.mostRecent().args[0].selected, 'filterByLatLong'),
    ).toBeFalse();
    expect(searchSpy).toHaveBeenCalled();
    expect(navigateSpy).toHaveBeenCalled();
  });

  it('should remove session coordinates when Near me is explicitly cleared', () => {
    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    const componentAccessor = component as unknown as {
      clearGeoLocation: () => void;
      geoLocationPositionKey: string;
      location: GeolocationPosition | undefined;
      sessionStorage: { get: (key: string) => unknown; set: (key: string, value: unknown) => void };
    };
    const position = { coords: { latitude: 51.5, longitude: -0.1 } } as GeolocationPosition;
    componentAccessor.location = position;
    component.searchService.geoLocationPosition = position;
    componentAccessor.sessionStorage.set(componentAccessor.geoLocationPositionKey, {
      latitude: position.coords.latitude,
      longitude: position.coords.longitude,
    });

    componentAccessor.clearGeoLocation();

    expect(componentAccessor.sessionStorage.get(componentAccessor.geoLocationPositionKey)).toBeUndefined();
  });

  it('should not set loading to true when more() is called', () => {
    fixture = TestBed.createComponent(ExploreComponent);
    component = fixture.componentInstance;
    component.loading = false;
    component.individualCampaigns = [];

    const campaignService = TestBed.inject(CampaignService);
    spyOn(campaignService, 'search').and.returnValue(NEVER);

    component.more();

    expect(component.loading).toBeFalse();
    expect(component.loadingMore).toBeTrue();
  });

  function makeComponentWithCampaign(campaign: Campaign) {
    const stubRoute = { queryParams: NEVER } as unknown as ActivatedRoute;
    stubRoute.params = of({});
    stubRoute.snapshot = new ActivatedRouteSnapshot();
    stubRoute.snapshot.data = { campaign: campaign, highlights: [] };

    TestBed.overrideProvider(ActivatedRoute, { useValue: stubRoute });

    fixture = TestBed.createComponent(ExploreComponent);
    return fixture.componentInstance;
  }
});
