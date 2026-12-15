import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { inject, TestBed } from '@angular/core/testing';
import { RouterModule } from '@angular/router';
import { MatomoModule } from 'ngx-matomo-client';
import { MatomoTestingModule } from 'ngx-matomo-client/testing';
import { InMemoryStorageService } from 'ngx-webstorage-service';
import { CookieService } from 'ngx-cookie-service';

import { IdentityService } from './identity.service';
import { environment } from '../environments/environment';
import { Person } from './person.model';

describe('IdentityService', () => {
  let cookies: Record<string, string>;
  let cookieService: jasmine.SpyObj<CookieService>;
  const getDummyPerson = (): Person => {
    return {
      first_name: 'Michelle',
      last_name: 'Obama',
      email_address: 'm.o@example.org',
    };
  };

  beforeEach(() => {
    cookies = {};
    cookieService = jasmine.createSpyObj<CookieService>('CookieService', ['get', 'set', 'delete']);
    cookieService.get.and.callFake((name) => cookies[name] ?? '');
    cookieService.set.and.callFake((name, value) => {
      cookies[name] = value;
    });
    cookieService.delete.and.callFake((name) => {
      delete cookies[name];
    });

    return TestBed.configureTestingModule({
      imports: [RouterModule.forRoot([])],
      providers: [
        IdentityService,
        { provide: CookieService, useValue: cookieService },
        InMemoryStorageService,
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: MatomoModule, useClass: MatomoTestingModule },
      ],
    });
  });

  it('should be created', () => {
    const service: IdentityService = TestBed.inject(IdentityService);
    expect(service).toBeTruthy();
  });

  // Test service injection loosely based on https://alligator.io/angular/testing-httpclient/
  it('should complete a create() with mocked service', inject(
    [HttpTestingController],
    (httpMock: HttpTestingController) => {
      const service: IdentityService = TestBed.inject(IdentityService);
      const person = getDummyPerson();

      service.create({ ...person, secretNumber: '123456' }).subscribe(
        (result) => {
          expect(result.first_name).toEqual('Michelle');
        },
        () => {
          expect(false).toBe(true); // Always fail if observable errors
        },
      );

      const mockPost = httpMock.expectOne(`${environment.identityApiPrefix}/people`);
      expect(mockPost.request.method).toEqual('POST');
      expect(mockPost.cancelled).toBeFalsy();
      expect(mockPost.request.responseType).toEqual('json');
      const personCreatedResponse = { ...person }; // Copy object w/ spread operator.
      mockPost.flush(personCreatedResponse);

      httpMock.verify();
    },
  ));

  it('logs in after setting the first password when Identity returns a JWT', async () => {
    const service = TestBed.inject(IdentityService);
    const httpMock = TestBed.inject(HttpTestingController);
    const jwt = `header.${btoa(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, sub: { complete: true } }),
    )}.signature`;
    cookies.SESSION = 'old ephemeral session';
    cookies.IS_LOGGED_IN = 'true';
    cookies['stripe-session-secret'] = 'old Stripe session';

    const loggedInPromise = service.setFirstPasswordWithToken('new-password', {
      person_uuid: 'person-id',
      email_address: 'donor@example.org',
      first_name: 'Donor',
      last_name: 'Example',
      secretNumber: '123456',
      valid: true,
    });
    const request = httpMock.expectOne(`${environment.identityApiPrefix}/people/setFirstPassword`);
    expect(request.request.method).toBe('POST');
    request.flush({ id: 'person-id', jwt });

    expect(await loggedInPromise).toBeTrue();
    expect(JSON.parse(cookies.SESSION!)).toEqual({ id: 'person-id', jwt });
    expect(cookies.IS_LOGGED_IN).toBe('true');
    expect(cookies['stripe-session-secret']).toBe('');
    httpMock.verify();
  });

  it('clears the ephemeral session and remains logged out when Identity returns no JWT', async () => {
    const service = TestBed.inject(IdentityService);
    const httpMock = TestBed.inject(HttpTestingController);
    cookies.SESSION = 'old ephemeral session';
    cookies.IS_LOGGED_IN = 'true';
    cookies['stripe-session-secret'] = 'old Stripe session';

    const loggedInPromise = service.setFirstPasswordWithToken('new-password', {
      person_uuid: 'person-id',
      email_address: 'donor@example.org',
      first_name: 'Donor',
      last_name: 'Example',
      secretNumber: '123456',
      valid: true,
    });
    httpMock.expectOne(`${environment.identityApiPrefix}/people/setFirstPassword`).flush({});

    expect(await loggedInPromise).toBeFalse();
    expect(cookies.SESSION).toBe('');
    expect(cookies.IS_LOGGED_IN).toBe('');
    expect(cookies['stripe-session-secret']).toBe('');
    httpMock.verify();
  });

  it('replaces an existing session with a JWT and clears the Stripe session cookie', () => {
    const service = TestBed.inject(IdentityService);
    const jwt = `header.${btoa(
      JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 3600, sub: { complete: true } }),
    )}.signature`;
    cookies.SESSION = 'old ephemeral session';
    cookies.IS_LOGGED_IN = 'true';
    cookies['stripe-session-secret'] = 'old Stripe session';

    expect(service.replaceSession('person-id', jwt)).toBeTrue();

    expect(JSON.parse(cookies.SESSION!)).toEqual({ id: 'person-id', jwt });
    expect(cookies.IS_LOGGED_IN).toBe('true');
    expect(cookies['stripe-session-secret']).toBe('');
  });

  it('replaces an existing session with no JWT by logging out', () => {
    const service = TestBed.inject(IdentityService);
    cookies.SESSION = 'old ephemeral session';
    cookies.IS_LOGGED_IN = 'true';
    cookies['stripe-session-secret'] = 'old Stripe session';

    expect(service.replaceSession()).toBeFalse();

    expect(cookies.SESSION).toBe('');
    expect(cookies.IS_LOGGED_IN).toBe('');
    expect(cookies['stripe-session-secret']).toBe('');
  });
});
