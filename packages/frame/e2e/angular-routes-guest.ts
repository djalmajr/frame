// Angular routes guest: a real @angular/router, synced with
// provideFrameSDK (routerSync) from @zomme/frame-angular (its dist).
import "@angular/compiler";
import { Component, inject, provideZonelessChangeDetection, signal } from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import {
  type CanActivateFn,
  NavigationEnd,
  provideRouter,
  Router,
  RouterOutlet,
  type Routes,
} from "@angular/router";
import { FrameSDKService, provideFrameSDK } from "@zomme/frame-angular";

@Component({ selector: "page-home", standalone: true, template: "<p>home</p>" })
class HomeComponent {}
@Component({ selector: "page-about", standalone: true, template: "<p>about</p>" })
class AboutComponent {}
@Component({ selector: "page-settings", standalone: true, template: "<p>settings</p>" })
class SettingsComponent {}
@Component({ selector: "page-not-found", standalone: true, template: "<p>not found</p>" })
class NotFoundComponent {}

const guard: CanActivateFn = (_route, state) => {
  const path = state.url.split(/[?#]/)[0];
  if (path === "/refused") return false;
  if (path === "/blocked") {
    return inject(Router).createUrlTree(["/about"]);
  }
  return true;
};

const routes: Routes = [
  { path: "angular-routes-guest.html", component: HomeComponent, canActivate: [guard] },
  { path: "about", component: AboutComponent, canActivate: [guard] },
  { path: "settings", component: SettingsComponent, canActivate: [guard] },
  { path: "blocked", component: AboutComponent, canActivate: [guard] },
  { path: "refused", component: AboutComponent, canActivate: [guard] },
  { path: "**", component: NotFoundComponent },
];

@Component({
  selector: "angular-routes-root",
  standalone: true,
  imports: [RouterOutlet],
  template: `
    <h1>Frame Angular routes e2e guest</h1>
    <p>Status: <span data-testid="guest-status">{{ status() }}</span></p>
    <p>Path: <span data-testid="guest-path">{{ path() }}</span></p>
    <button type="button" (click)="go('/about')">Navigate to /about</button>
    <button type="button" (click)="go('/settings')">Navigate to /settings</button>
    <button type="button" (click)="back()">Go back</button>
    <button type="button" (click)="forward()">Go forward</button>
    <router-outlet></router-outlet>
  `,
})
class RoutesGuestComponent {
  private readonly router = inject(Router);
  private readonly sdk = inject(FrameSDKService);

  protected readonly status = signal("initializing");
  protected readonly path = signal(this.router.url);

  constructor() {
    this.sdk.isReady$.subscribe((ready) => {
      if (ready && this.sdk.sdkAvailable) this.status.set("ready");
    });
    this.sdk.sdkAvailable$.subscribe((available) => {
      if (available && this.sdk.isReady) this.status.set("ready");
    });
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.path.set(event.urlAfterRedirects);
      }
    });
  }

  go(path: string): void {
    void this.router.navigateByUrl(path);
  }

  back(): void {
    window.history.back();
  }

  forward(): void {
    window.history.forward();
  }
}

bootstrapApplication(RoutesGuestComponent, {
  providers: [
    provideZonelessChangeDetection(),
    provideRouter(routes),
    provideFrameSDK({ routerSync: true }),
  ],
}).catch(console.error);
