// Angular guest page: the published dist of @zomme/frame-angular,
// with a default component, an OnPush one and a computed() over the
// props, all visible on the page for the tests to assert on.
import "@angular/compiler";
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  provideZonelessChangeDetection,
  signal,
} from "@angular/core";
import { bootstrapApplication } from "@angular/platform-browser";
import {
  FramePropsService,
  FrameSDKService,
  frameSDK,
  injectFrameProps,
  provideFrameSDK,
} from "@zomme/frame-angular";

window.name = String(Number(window.name || "0") + 1);
const loads = window.name;

interface GuestProps {
  theme?: string;
  count?: number;
  user?: { name: string; role: string };
  save?: (payload: unknown) => Promise<unknown>;
  pathname?: string;
  enabled?: boolean;
  apiUrl?: string;
  allow?: string;
}

@Component({
  selector: "onpush-props",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<pre data-testid="onpush-props">{{ view() }}</pre>`,
})
class OnPushPropsComponent {
  private readonly props = injectFrameProps<GuestProps>();

  private readonly frameProps = inject(FramePropsService);

  protected readonly view = computed(() =>
    JSON.stringify(
      {
        theme: this.props.theme(),
        count: this.props.count(),
        user: this.props.user(),
        save: typeof this.frameProps.get<Record<string, unknown>>().save,
      },
      null,
      2,
    ),
  );
}

@Component({
  selector: "angular-guest-root",
  standalone: true,
  imports: [OnPushPropsComponent],
  template: `
    <h1>Frame Angular e2e guest</h1>
    <p>Status: <span data-testid="guest-status">{{ status() }}</span></p>
    <p>Loads: <span data-testid="guest-loads">{{ loads }}</span></p>
    <button type="button" (click)="emitHello()">Emit a hello event to the host</button>
    <button type="button" (click)="callSave()">Call the host save function</button>
    <h2>Props received from the host</h2>
    <pre data-testid="guest-props">{{ propsView() }}</pre>
    <h2>Computed over the props</h2>
    <pre data-testid="guest-computed">{{ summary() }}</pre>
    <onpush-props></onpush-props>
    <h2>FrameSDKService props</h2>
    <pre data-testid="sdk-props">{{ sdkPropsView() }}</pre>
    <h2>Events received from the host</h2>
    <pre data-testid="guest-events">{{ eventsView() }}</pre>
    <h2>Calls this page made to the host</h2>
    <pre data-testid="guest-calls">{{ callsView() }}</pre>
  `,
})
class GuestComponent {
  private readonly frameProps = inject(FramePropsService);
  private readonly sdk = inject(FrameSDKService<GuestProps>);
  private readonly props = injectFrameProps<GuestProps>();

  protected readonly loads = loads;
  protected readonly status = signal("initializing");
  protected readonly events = signal<unknown[]>([]);
  protected readonly calls = signal<unknown[]>([]);
  protected readonly sdkProps = signal<unknown>({});

  protected readonly propsView = computed(() =>
    JSON.stringify(
      {
        theme: this.props.theme(),
        count: this.props.count(),
        user: this.props.user(),
        save: typeof this.frameProps.get<Record<string, unknown>>().save,
        pathname: this.props.pathname(),
        enabled: this.props.enabled(),
        apiUrl: this.props.apiUrl(),
        allow: this.props.allow(),
        keys: Object.keys(this.frameProps.get<Record<string, unknown>>()).sort(),
      },
      null,
      2,
    ),
  );

  protected readonly summary = computed(() =>
    JSON.stringify({ theme: this.props.theme(), count: this.props.count() }, null, 2),
  );

  protected readonly sdkPropsView = computed(() => JSON.stringify(this.sdkProps(), null, 2));
  protected readonly eventsView = computed(() => JSON.stringify(this.events(), null, 2));
  protected readonly callsView = computed(() => JSON.stringify(this.calls(), null, 2));

  constructor() {
    this.sdk.isReady$.subscribe((ready) => {
      if (ready && this.sdk.sdkAvailable) this.status.set("ready");
    });
    this.sdk.sdkAvailable$.subscribe((available) => {
      if (available) {
        this.status.set(this.sdk.isReady ? "ready" : "initializing");
        frameSDK.register("echo", async (value: unknown) => value);
      }
    });
    // props$ only: no watch$() or watchProps$() subscription anywhere.
    this.sdk.props$.subscribe((value) => this.sdkProps.set(value));
    this.sdk.on("from-host", (data) => {
      this.events.set([...this.events(), data]);
    });
  }

  emitHello(): void {
    this.frameProps.emit("hello", { hello: "world" });
  }

  async callSave(): Promise<void> {
    try {
      const result = await this.props.save({ from: "guest" });
      this.calls.set([...this.calls(), { kind: "save", result }]);
    } catch (error) {
      this.calls.set([...this.calls(), { kind: "save", error: (error as Error).message }]);
    }
  }
}

bootstrapApplication(GuestComponent, {
  providers: [provideZonelessChangeDetection(), provideFrameSDK({ routerSync: false })],
}).catch(console.error);
