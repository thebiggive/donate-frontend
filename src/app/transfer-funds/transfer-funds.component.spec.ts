import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatRadioModule } from '@angular/material/radio';
import { MatSelectModule } from '@angular/material/select';
import { MatStepperModule } from '@angular/material/stepper';
import { RouterModule } from '@angular/router';
import { MatomoModule } from 'ngx-matomo-client';
import { MatomoTestingModule } from 'ngx-matomo-client/testing';
import { InMemoryStorageService } from 'ngx-webstorage-service';

import { TBG_DONATE_STORAGE } from '../donation.service';
import { TransferFundsComponent } from './transfer-funds.component';

describe('TransferFundsComponent', () => {
  let component: TransferFundsComponent;
  let fixture: ComponentFixture<TransferFundsComponent>;

  beforeEach(() => {
    void TestBed.configureTestingModule({
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      imports: [
        FormsModule,
        MatButtonModule,
        MatCheckboxModule,
        MatDialogModule,
        MatIconModule,
        MatInputModule,
        MatRadioModule,
        MatProgressSpinnerModule,
        MatSelectModule,
        MatStepperModule,
        ReactiveFormsModule,
        RouterModule.forRoot([
          {
            path: 'transfer-funds',
            component: TransferFundsComponent,
          },
        ]),
      ],
      providers: [
        InMemoryStorageService,
        { provide: TBG_DONATE_STORAGE, useExisting: InMemoryStorageService },
        { provide: MatomoModule, useClass: MatomoTestingModule },
      ],
    });
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      schemas: [CUSTOM_ELEMENTS_SCHEMA],
      imports: [],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });

    fixture = TestBed.createComponent(TransferFundsComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('totalToTransfer', () => {
    it('adds the percentage tip to a plain credit amount', () => {
      component.creditAmountField?.setValue('50');

      // Default tip is 15% of £50 = £7 (floored).
      expect(component.totalToTransfer).toBe(57);
    });

    it('adds the percentage tip when the credit amount has a £ prefix', () => {
      component.creditAmountField?.setValue('£50');

      expect(component.totalToTransfer).toBe(57);
    });

    it('adds the percentage tip when the credit amount has a $ prefix', () => {
      component.creditAmountField?.setValue('$50');

      expect(component.totalToTransfer).toBe(57);
    });

    it('adds a custom tip when the credit amount has a currency prefix', () => {
      component.creditAmountField?.setValue('£50');
      component.amountsGroup.get('tipPercentage')?.setValue('Other');
      component.customTipAmountField?.setValue('£5');

      expect(component.totalToTransfer).toBe(55);
    });
  });
});
