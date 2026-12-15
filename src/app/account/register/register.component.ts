import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  OnInit,
  PLATFORM_ID,
  ViewChild,
  inject,
  ChangeDetectorRef,
  ChangeDetectionStrategy,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import {
  BiggiveButton,
  BiggiveFormFieldSelect,
  BiggiveHeading,
  BiggivePageSection,
  BiggiveTextInput,
} from '@biggive/components-angular';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { FormBuilder, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { IdentityService } from '../../identity.service';
import { environment } from '../../../environments/environment';
import { EMAIL_REGEXP } from '../../validators/patterns';
import { ActivatedRoute, Router } from '@angular/router';
import { DomSanitizer, SafeHtml } from '@angular/platform-browser';
import { transferFundsPath } from '../../app.routes';
import { WidgetInstance } from 'friendly-challenge';
import { flags } from '../../featureFlags';
import type { LoginNavigationState } from '../../login/login.component';
import { PageMetaService } from '../../page-meta.service';
import { NavigationService } from '../../navigation.service';
import { BackendError, errorDescription, errorDetails } from '../../backendError';
import { addBodyClass, removeBodyClass } from '../../bodyStyle';
import { VerifyEmailComponent } from '../../verify-email/verify-email.component';
import { EmailVerificationToken } from '../../email-verification-token.resolver';
import { MatIcon } from '@angular/material/icon';
import { minPasswordLength } from '../../../environments/common';
import { PasswordInputComponent } from '../../password-input/password-input.component';

@Component({
  selector: 'app-register',
  imports: [
    BiggiveButton,
    BiggiveHeading,
    BiggivePageSection,
    BiggiveTextInput,
    MatButtonModule,
    MatDialogModule,
    MatFormFieldModule,
    MatInputModule,
    MatProgressSpinnerModule,
    ReactiveFormsModule,
    VerifyEmailComponent,
    MatIcon,
    BiggiveFormFieldSelect,
    PasswordInputComponent,
  ],
  templateUrl: './register.component.html',
  changeDetection: ChangeDetectionStrategy.Eager,
  styleUrl: 'register.component.scss',
})
export class RegisterComponent implements OnInit, OnDestroy, AfterViewInit {
  private readonly formBuilder = inject(FormBuilder);
  private readonly identityService = inject(IdentityService);
  private readonly pageMeta = inject(PageMetaService);
  private readonly router = inject(Router);
  private sanitizer = inject(DomSanitizer);
  private readonly activatedRoute = inject(ActivatedRoute);
  private platformId = inject(PLATFORM_ID);

  @ViewChild('frccaptcha', { static: false })
  protected friendlyCaptcha!: ElementRef<HTMLElement>;
  friendlyCaptchaSiteKey = environment.friendlyCaptchaSiteKey;
  protected readonly transferFundsPath = transferFundsPath;

  protected processing = false;
  protected error?: string;
  registrationForm!: FormGroup;
  private changeDetectorRef = inject(ChangeDetectorRef);

  protected registerPostDonationForm = new FormGroup({
    password: new FormControl('', [Validators.required, Validators.minLength(minPasswordLength)]),
  });

  protected errorHtml: SafeHtml | undefined;
  private friendlyCaptchaSolution: string | undefined;
  protected readonly flags = flags;
  private friendlyCaptchaWidget!: WidgetInstance;
  protected redirectPath: string = 'my-account';
  protected loginLink!: string;
  protected verificationLinkSentToEmail?: string;

  protected verificationCodeSupplied?: string;
  protected emailVerificationToken?: EmailVerificationToken;
  protected readonly enableOrgAccount = this.flags.enableOrgAccount;
  protected accountType: 'individual' | 'organisation' = 'individual';

  constructor() {
    this.emailVerificationToken = this.activatedRoute.snapshot.data.emailVerificationToken;
  }

  ngOnDestroy() {
    removeBodyClass(this.platformId, 'primary-colour');
  }

  ngOnInit() {
    this.pageMeta.setCommon('Register', 'Register for a Big Give account', null);

    addBodyClass(this.platformId, 'primary-colour');

    this.registrationForm = this.formBuilder.group({
      firstName: [null, [Validators.required]],
      lastName: [null, [Validators.required]],
      password: [null, [Validators.required, Validators.minLength(minPasswordLength)]],
      emailAddress: [null, [Validators.required, Validators.pattern(EMAIL_REGEXP)]],
    });

    const redirectParam = this.activatedRoute.snapshot.queryParams.r as string | undefined;

    // allowed chars in URL to redirect to: a-z, A-Z, 0-9, - _ /
    if (redirectParam && NavigationService.isAllowableRedirectPath(redirectParam)) {
      this.redirectPath = NavigationService.normaliseRedirectPath(redirectParam);
    }

    this.loginLink = `/login/?r=` + encodeURIComponent(this.redirectPath);

    if (environment.environmentId === 'regression' || flags.bypassFriendlyCaptcha) {
      this.friendlyCaptchaSolution = 'dummy-captcha-code';
    }
  }

  async ngAfterViewInit() {
    if (!isPlatformBrowser(this.platformId)) {
      return;
    }

    if (environment.environmentId === 'regression' || flags.bypassFriendlyCaptcha) {
      this.friendlyCaptchaSolution = 'dummy-captcha-code';
      return;
    }

    this.friendlyCaptchaWidget = new WidgetInstance(this.friendlyCaptcha.nativeElement, {
      doneCallback: (solution) => {
        this.friendlyCaptchaSolution = solution;
        this.changeDetectorRef.markForCheck();
      },
      errorCallback: () => {
        this.changeDetectorRef.markForCheck();
      },
    });
    await this.friendlyCaptchaWidget.start();
  }

  async register(): Promise<void> {
    this.errorHtml = this.error = undefined;

    if (!this.registrationForm.valid && this.readyToTakeAccountDetails) {
      // Ensure the UI marks the fields as touched so any field-level UI (present or future) can react.
      this.registrationForm.markAllAsTouched();

      const emailErrors = this.registrationForm.controls?.emailAddress?.errors;
      const passwordErrors = this.registrationForm.controls?.password?.errors;
      const firstNameErrors = this.registrationForm.controls?.firstName?.errors;
      const lastNameErrors = this.registrationForm.controls?.lastName?.errors;

      const missing: string[] = [];
      if (emailErrors?.['required']) missing.push('Email address');
      if (passwordErrors?.['required']) missing.push('Password');

      if (this.accountType === 'individual') {
        if (firstNameErrors?.['required']) missing.push('First name');
        if (lastNameErrors?.['required']) missing.push('Last name');
      } else {
        if (lastNameErrors?.['required']) missing.push('Organisation name');
      }

      if (missing.length) {
        if (missing.length === 1) {
          this.error = `${missing[0]} is required`;
        } else if (missing.length === 2) {
          this.error = `${missing[0]} and ${missing[1]} are required`;
        } else {
          const allButLast = missing.slice(0, -1).join(', ');
          const last = missing[missing.length - 1];
          this.error = `${allButLast}, and ${last} are required`;
        }
        return;
      }

      if (emailErrors?.['pattern']) {
        this.error = `'${emailErrors!['pattern'].actualValue}' is not a recognised email address`;
        return;
      }

      if (passwordErrors?.['minlength']) {
        this.error = `Password must be at least ${passwordErrors!['minlength'].requiredLength} characters`;
        return;
      }

      console.error('Unhandled registration error:', this.registrationForm.errors);
      this.error = 'Unknown Error - please try again or contact us if this error persists';
      return;
    }

    this.processing = true;
    await this.doRegistrationAndLogin(this.friendlyCaptchaSolution);
  }

  private async doRegistrationAndLogin(captchaResponse: string | undefined = undefined) {
    const emailAddress =
      (this.verificationCodeSupplied && this.verificationLinkSentToEmail) || this.registrationForm.value.emailAddress;
    const firstName = this.registrationForm.value.firstName;
    const lastName = this.registrationForm.value.lastName;

    if (!this.verificationCodeSupplied) {
      await this.requestVerificationCode(captchaResponse, emailAddress);
      return;
    }

    this.identityService
      .create({
        captcha_code: captchaResponse,
        email_address: emailAddress,
        first_name: firstName,
        last_name: lastName,
        is_organisation: this.accountType === 'organisation',
        raw_password: this.registrationForm.value.password,
        secretNumber: this.verificationCodeSupplied,
      })
      .subscribe({
        next: async (person) => {
          const loggedIn = this.identityService.replaceSession(person.id, person.completion_jwt);
          if (loggedIn) {
            await this.router.navigateByUrl(this.redirectPath);
          } else {
            const state: LoginNavigationState = { newAccountRegistration: true };
            await this.router.navigateByUrl('/login' + '?r=' + encodeURIComponent(this.redirectPath), {
              state: state,
            });
          }
        },
        error: async (error) => {
          this.extractErrorMessage(error);
          this.processing = false;
          if (environment.environmentId === 'regression' || flags.bypassFriendlyCaptcha) {
            this.friendlyCaptchaSolution = 'dummy-captcha-code';
          } else {
            this.friendlyCaptchaWidget?.reset();
            await this.friendlyCaptchaWidget?.start();
          }
          this.changeDetectorRef.markForCheck();
        },
      });
  }

  private async requestVerificationCode(captchaResponse: string | undefined, emailAddress: string) {
    if (!captchaResponse && (flags.bypassFriendlyCaptcha || environment.environmentId === 'regression')) {
      captchaResponse = 'dummy-captcha-code';
    }

    if (!captchaResponse) {
      this.error = 'Captcha error – please try again';
      this.processing = false;
      return;
    }

    const emailErrors = this.registrationForm.controls?.emailAddress?.errors;
    if (emailErrors) {
      // only concerned with email address errors as we are not using other parts of the form for this action.
      if (emailErrors?.['required']) {
        this.error = 'Email address is required';
      } else if (emailErrors?.['pattern']) {
        this.error = `'${emailErrors!['pattern'].actualValue}' is not a recognised email address`;
      } else {
        console.error({ registrationFormWithErrors: this.registrationForm });
        this.error = 'Unknown Error - please try again or contact us if this error persists';
      }

      this.processing = false;
      return;
    }

    try {
      await this.identityService.requestEmailAuthToken(emailAddress, {
        captcha_code: captchaResponse,
        regularGiving: false,
      });
      this.verificationLinkSentToEmail = emailAddress;
      this.changeDetectorRef.markForCheck();
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    } catch (error: any) {
      this.extractErrorMessage(error);
      this.changeDetectorRef.markForCheck();
    } finally {
      this.processing = false;
      if (environment.environmentId === 'regression' || flags.bypassFriendlyCaptcha) {
        this.friendlyCaptchaSolution = 'dummy-captcha-code';
      } else {
        this.friendlyCaptchaWidget?.reset();
        await this.friendlyCaptchaWidget?.start();
      }
      this.changeDetectorRef.markForCheck();
    }
  }

  private login(captchaResponse: string | undefined) {
    if (!captchaResponse && (flags.bypassFriendlyCaptcha || environment.environmentId === 'regression')) {
      captchaResponse = 'dummy-captcha-code';
    }

    if (!captchaResponse) {
      this.error = 'Captcha error – please try again';
      this.processing = false;
      return;
    }

    this.identityService
      .login({
        captcha_code: captchaResponse,
        email_address: this.registrationForm.value.emailAddress,
        raw_password: this.registrationForm.value.password,
      })
      .subscribe({
        next: async () => {
          await this.router.navigateByUrl('/' + transferFundsPath);
        },
        error: (error) => {
          this.error =
            'Auto login: ' + (error.error.description !== undefined ? error.error.description : error.message) ||
            'Unknown error';
          this.processing = false;
          this.changeDetectorRef.markForCheck();
        },
      });
  }

  async verificationCodeEntered(verificationCode: string) {
    this.processing = true;
    const tokenValid = await this.identityService.checkNewAccountEmailVerificationTokenValid({
      secret: verificationCode,
      emailAddress: this.verificationLinkSentToEmail,
    });

    console.log({ tokenValid });

    if (!tokenValid) {
      this.error =
        "Sorry, we couldn't confirm that code. Please try again, or refresh the page and re-enter your email address to generate a new code.";
      this.processing = false;
      this.changeDetectorRef.markForCheck();
      return;
    }

    this.error = undefined;
    this.verificationCodeSupplied = verificationCode;
    this.processing = false;
    this.changeDetectorRef.markForCheck();
  }

  get readyToTakeAccountDetails(): boolean {
    return !!this.verificationCodeSupplied || !!this.emailVerificationToken?.valid;
  }

  setAccountType = (type: string): void => {
    if (type !== 'organisation' && type !== 'individual') {
      throw new Error('Invalid account type');
    }

    this.accountType = type;

    // Toggle validators depending on account type
    const firstNameCtrl = this.registrationForm.get('firstName');
    const lastNameCtrl = this.registrationForm.get('lastName');

    if (firstNameCtrl && lastNameCtrl) {
      if (this.accountType === 'organisation') {
        // Organisation accounts: Organisation Name is stored in lastName and is always required (set at form init).
        // First name is not applicable/optional so remove required.
        firstNameCtrl.clearValidators();
        firstNameCtrl.updateValueAndValidity({ emitEvent: false });
      } else {
        // Individual accounts: First name required; last name remains required from form init.
        firstNameCtrl.setValidators([Validators.required]);
        firstNameCtrl.updateValueAndValidity({ emitEvent: false });
      }
    }

    // markForCheck seems to be needed since this is called from the BG component, outside the Angular zone.
    this.changeDetectorRef.markForCheck();
  };

  async registerPostDonation() {
    this.processing = true;
    this.registerPostDonationForm.markAllAsTouched();
    const password = this.registerPostDonationForm.value.password;

    const passwordErrors = this.registerPostDonationForm.controls.password.errors;
    if (passwordErrors?.required) {
      this.error = 'Password is required';
      this.processing = false;
      return;
    }

    let loggedIn: boolean;
    try {
      loggedIn = await this.identityService.setFirstPasswordWithToken(password!, this.emailVerificationToken!);
      /* eslint-disable-next-line @typescript-eslint/no-explicit-any */
    } catch (error: any) {
      this.extractErrorMessage(error);
      this.processing = false;
      return;
    }

    if (loggedIn) {
      await this.router.navigateByUrl(this.redirectPath);
    } else {
      const state: LoginNavigationState = { newAccountRegistration: true };
      await this.router.navigateByUrl('/login' + '?r=' + encodeURIComponent(this.redirectPath), {
        state: state,
      });
    }
    this.processing = false;
  }

  private extractErrorMessage = (error: BackendError) => {
    const errorInfo = errorDetails(error);
    if (errorInfo.htmlDescription) {
      // this HTML can only have come back from our identity server, which we consider trustworthy.
      this.errorHtml = this.sanitizer.bypassSecurityTrustHtml(errorInfo.htmlDescription);
    } else {
      this.error = errorDescription(error);
    }
  };
}
