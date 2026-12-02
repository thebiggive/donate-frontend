import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, CUSTOM_ELEMENTS_SCHEMA, ChangeDetectionStrategy } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialogModule } from '@angular/material/dialog';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatomoTestingModule } from 'ngx-matomo-client/testing';
import { InMemoryStorageService } from 'ngx-webstorage-service';
import { of } from 'rxjs';

import { DonationStartContainerComponent } from './donation-start-container.component';
import { DonationStartFormComponent } from '../donation-start-form/donation-start-form.component';
import { TBG_DONATE_STORAGE } from '../../donation.service';
import { CloudflareService } from '../../cloudflare.service';
import { Person } from '../../person.model';
import { MatomoModule } from 'ngx-matomo-client';

// See https://medium.com/angular-in-depth/angular-unit-testing-viewchild-4525e0c7b756
@Component({
  selector: 'app-donation-start-form',
  template: '',
  providers: [
    {
      provide: DonationStartFormComponent,
      useClass: DonationStartFormStubComponent,
    },
  ],
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [MatDialogModule, RouterLink],
})
class DonationStartFormStubComponent {
  resumeDonationsIfPossible() {}
}

describe('DonationStartContainer', () => {
  let component: DonationStartContainerComponent;
  let fixture: ComponentFixture<DonationStartContainerComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      imports: [MatDialogModule, RouterLink, DonationStartContainerComponent, DonationStartFormStubComponent],
      providers: [
        {
          provide: ActivatedRoute,
          useValue: {
            queryParams: of({}),
            snapshot: {
              data: { campaign: getDummyCampaign('testCampaignIdForStripe') },
            },
          },
        },
        InMemoryStorageService,
        { provide: MatomoModule, useClass: MatomoTestingModule },
        { provide: TBG_DONATE_STORAGE, useExisting: InMemoryStorageService },
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(DonationStartContainerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it(`should call Identity.getIdAndJWT()`, () => {
    // This leads to conditional Person-loading logic afterwards, where applicable.
    spyOn(component.identityService, 'getIdAndJWT');
    component.ngAfterViewInit();
    expect(component).toBeTruthy();
    expect(component.identityService.getIdAndJWT).toHaveBeenCalled();
  });

  it('retries loading authed person when Cloudflare challenge passes and donor is not loaded', () => {
    spyOn(component.identityService, 'getIdAndJWT').and.returnValue({ id: 'test-person-id', jwt: 'test-jwt' });
    spyOn(component, 'loadAuthedPersonInfo');
    component.donor = undefined;

    const cfService = TestBed.inject(CloudflareService);
    cfService.notifyPassed();

    expect(component.loadAuthedPersonInfo).toHaveBeenCalledWith('test-person-id', 'test-jwt');
  });

  it('updates donor when setDonor is called', () => {
    const dummyPerson = { id: 'p123', first_name: 'Jane' } as Person;
    component.setDonor(dummyPerson);
    expect(component.donor).toEqual(dummyPerson);
  });

  const getDummyCampaign = (campaignId: string) => {
    return {
      id: campaignId,
      aims: ['Aim 1'],
      amountRaised: 200.0,
      banner: {
        uri: 'https://example.com/some-banner.png',
      },
      beneficiaries: ['Other'],
      budgetDetails: [
        {
          description: 'budget line 1',
          amount: 2000.01,
        },
      ],
      categories: ['Animals'],
      championName: 'Big Give Match Fund',
      isRegularGiving: false,
      charity: {
        id: '0011r00002HHAprAAH',
        name: 'Awesome Charity',
        optInStatement: 'Opt in statement.',
        regulatorNumber: '123456',
        regulatorRegion: 'Scotland',
        stripeAccountId: campaignId === 'testCampaignIdForStripe' ? 'testStripeAcctId' : undefined,
        website: 'https://www.awesomecharity.co.uk',
      },
      currencyCode: 'GBP',
      donationCount: 4,
      endDate: new Date('2050-01-01T00:00:00'),
      impactReporting: 'Impact reporting plan',
      impactSummary: 'Impact overview',
      isMatched: true,
      locations: [{ countryName: 'United Kingdom', regionCode: null }],
      matchFundsRemaining: 987.0,
      matchFundsTotal: 988.0,
      parentUsesSharedFunds: false,
      problem: 'The situation',
      quotes: [
        {
          quote: 'Some quote',
          person: 'Someones quote',
        },
      ],
      ready: true,
      solution: 'The solution',
      startDate: new Date(),
      status: 'Active',
      summary: 'Some long summary',
      title: 'Some title',
      updates: [],
      usesSharedFunds: false,
      alternativeFundUse: 'Some information about what happens if funds are not used',
      championOptInStatement: undefined,
      championRef: undefined,
      hidden: false,
      parentRef: undefined,
      surplusDonationInfo: undefined,
      target: 2000.01,
      thankYouMessage: undefined,
      video: {
        provider: 'youtube',
        key: '1G_Abc2delF',
      },
    };
  };
});
