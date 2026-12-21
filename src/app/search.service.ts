import { EventEmitter, Injectable } from '@angular/core';
import { Params } from '@angular/router';
import { CampaignGroupsService } from './campaign-groups.service';

export type SelectedType = {
  beneficiary?: string;
  category?: string;
  country?: string;
  sortField?: string;
  term?: string;
  ukRegion?: string;
  theme?: string;
};

export type SearchLocation = {
  coords: {
    latitude: number;
    longitude: number;
  };
};

const sortOptions = {
  amountRaised: 'Most raised',
  leastRaised: 'Least raised',
  matchFundsRemaining: 'Most funds remaining',
  closeToTarget: 'Nearest target',
  relevance: 'Most relevant',
  location: 'Closest',
} as const;

type camelCaseSortOption = keyof typeof sortOptions;
type sortLabel = (typeof sortOptions)[camelCaseSortOption];

@Injectable({
  providedIn: 'root',
})
export class SearchService {
  selected: { [key: string]: string } & { term?: string }; // SelectedType but allowing string key lookups.

  changed: EventEmitter<boolean>; // Value indicates if an interactive UI change triggered this.

  nonDefaultsActive: boolean;
  selectedSortLabel?: sortLabel;
  geoLocationPosition: SearchLocation | undefined;

  constructor() {
    this.changed = new EventEmitter();
    this.selected = SearchService.selectedDefaults();
    this.nonDefaultsActive = false;
  }

  static selectedDefaults(defaultSort = ''): SelectedType {
    return {
      beneficiary: '',
      category: '',
      country: '',
      sortField: defaultSort,
      term: '',
      ukRegion: '',
      theme: '',
    };
  }

  doSearchAndFilterAndSort(
    customSearchEvent: {
      searchText: string | null;
      sortBy: string | null;
      filterTheme?: string | null;
      filterCategory?: string | null;
      filterBeneficiary?: string | null;
      filterLocation: string | null;
      filterUKRegion?: string | null;
    },
    defaultSort: camelCaseSortOption,
  ): SearchResult {
    if (
      customSearchEvent.searchText &&
      customSearchEvent.searchText.trim().length < 3 &&
      customSearchEvent.searchText.trim().length > 0
    ) {
      // the backend search currently uses trigrams so would return no results for a one or two letter query.
      return { ok: false, userErrorMessage: 'Please use at least three letters in your search query' };
    }

    this.nonDefaultsActive = true;
    const beneficiaryFromTheme = this.beneficiaryFromTheme(customSearchEvent.filterTheme);
    const categoryFromTheme = this.categoryFromTheme(customSearchEvent.filterTheme);
    if (beneficiaryFromTheme) {
      this.selected['beneficiary'] = beneficiaryFromTheme;
    } else if (customSearchEvent.filterBeneficiary) {
      this.selected['beneficiary'] = customSearchEvent.filterBeneficiary;
    } else {
      this.selected['beneficiary'] = '';
    }

    if (categoryFromTheme) {
      this.selected['category'] = categoryFromTheme;
    } else if (customSearchEvent.filterCategory) {
      this.selected['category'] = customSearchEvent.filterCategory;
    } else {
      this.selected['category'] = '';
    }

    this.selected['theme'] = customSearchEvent.filterTheme ? customSearchEvent.filterTheme : '';

    this.selected['country'] = customSearchEvent.filterLocation ? customSearchEvent.filterLocation : '';
    this.selected['ukRegion'] = customSearchEvent.filterUKRegion ? customSearchEvent.filterUKRegion : '';

    const blankSearchText = !customSearchEvent.searchText || customSearchEvent.searchText.trim() === '';

    const previousSearchText = this.selected.term;
    // this helps for comparing the new search text with the previous, because 'null' and 'undefined' are changed to ''
    this.selected.term = blankSearchText ? '' : customSearchEvent.searchText || '';
    this.selected['sortField'] = SearchService.sortFieldToCamelCase(customSearchEvent.sortBy, defaultSort);

    this.updateSelectedSortLabel();

    if (this.selected.term !== previousSearchText) {
      if (blankSearchText) {
        // Reset everything
        this.reset(defaultSort, false);
      }

      // If search text changed and new search text is not blank, we want to re-sort by relevance. DON-558.
      this.selected['sortField'] = 'relevance';
    }

    this.changed.emit(true);

    return { ok: true };
  }

  private beneficiaryFromTheme(theme: string | undefined | null): string | undefined {
    if (theme && CampaignGroupsService.getBeneficiaryNames().includes(theme)) {
      return theme;
    }

    return undefined;
  }

  private categoryFromTheme(theme: string | undefined | null): string | undefined {
    if (theme && CampaignGroupsService.getCategoryNames().includes(theme)) {
      return theme;
    }

    return undefined;
  }

  private static sortFieldToCamelCase(sortBy: string | null, defaultSort: camelCaseSortOption): camelCaseSortOption {
    let selected;

    // Not sure why TS isn't inferring `sortOptions`'s type any more; using `as` for now.
    (Object.keys(sortOptions) as camelCaseSortOption[]).forEach((key: camelCaseSortOption) => {
      if (sortBy === key || sortBy === sortOptions[key]) {
        selected = key;
      }
    });

    return selected ?? defaultSort;
  }

  private updateSelectedSortLabel() {
    switch (this.selected['sortField']) {
      case 'matchFundsRemaining':
        this.selectedSortLabel = sortOptions.matchFundsRemaining;
        break;
      case 'amountRaised':
        this.selectedSortLabel = sortOptions.amountRaised;
        break;
      case 'closeToTarget':
        this.selectedSortLabel = sortOptions.closeToTarget;
        break;
      case 'leastRaised':
        this.selectedSortLabel = sortOptions.leastRaised;
        break;
      case 'relevance':
        this.selectedSortLabel = sortOptions.relevance;
        break;
      case 'location':
        this.selectedSortLabel = sortOptions.location;
        break;
      default:
        console.log('No active sort field name match');
    }
  }

  filter(filterName: string, value: string) {
    this.nonDefaultsActive = true;
    this.selected[filterName] = value;
    this.changed.emit(true);
  }

  /**
   * Get just the params which should be in the query string as they diverge
   * from the defaults.
   */
  getQueryParams(defaultSort = '', location: SearchLocation | undefined): { [key: string]: string } {
    const defaults: { [key: string]: string } = SearchService.selectedDefaults(defaultSort);
    const queryParams: { [key: string]: string } = {};
    const length = this.selected.term?.length || 0;

    for (const key in this.selected) {
      // Non-default selections should go to the page's query params. The "global default" sort
      // order should too iff there is a search term active, since the default sort in that
      // specific scenario is 'relevance'.
      if (this.selected[key] !== defaults[key] || (key === 'sortField' && length > 0)) {
        queryParams[key] = String(this.selected[key]);
      }
    }

    if (this.selected['sortField'] === 'relevance' && length === 0) {
      delete queryParams['sortField'];
    }

    if (location) {
      queryParams['filterByLatLong'] = 'true';

      // we don't put the actual location for privacy, put a random number to make sure the query string changes every time and the change can be picked up by event listeners.
      queryParams['r'] = Math.random().toString();
    } else {
      delete queryParams['filterByLatLong'];
      delete queryParams['r'];
    }

    return queryParams;
  }

  /**
   * Apply search state from a route.
   */
  loadQueryParams(queryParams: Params, defaultSort: string) {
    this.reset(defaultSort, true);

    if (Object.keys(queryParams).length > 0) {
      for (const key of Object.keys(queryParams)) {
        this.selected[key] = queryParams[key];

        if (key !== 'sortField' && this.selected[key]) {
          this.nonDefaultsActive = true;
        }
      }
    }

    this.updateSelectedSortLabel();

    this.changed.emit(false);
  }

  reset(defaultSort: string, skipChangeEvent: boolean) {
    this.nonDefaultsActive = false;
    this.selected = SearchService.selectedDefaults(defaultSort);

    if (!skipChangeEvent) {
      this.changed.emit(true);
    }
  }

  search(term: string, defaultSort: string) {
    this.nonDefaultsActive = true;
    this.selected.term = term;
    this.selected['sortField'] = term.length > 0 ? '' : defaultSort;
    this.changed.emit(true);
  }

  sort(selectedSort: string) {
    this.selected['sortField'] = selectedSort;
    this.updateSelectedSortLabel();
    this.changed.emit(true);
  }

  hasGeoLocationSet(): boolean {
    return this.selected['filterByLatLong'] === 'true';
  }
}

export type SearchResult = { ok: true } | { ok: false; userErrorMessage: string };
