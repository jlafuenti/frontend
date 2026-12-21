import { mdiAccountVoice } from "@mdi/js";
import type { PropertyValues } from "lit";
import { LitElement, css, html, nothing } from "lit";
import { customElement, state } from "lit/decorators";
import memoizeOne from "memoize-one";
import { consume } from "../../../common/decorators/consume";
import { consumeLocalize } from "../../../common/decorators/consume-context-entry";
import { computeDeviceName } from "../../../common/entity/compute_device_name";
import { computeDomain } from "../../../common/entity/compute_domain";
import { computeEntityEntryName } from "../../../common/entity/compute_entity_name_display";
import type { LocalizeFunc } from "../../../common/translations/localize";
import "../../../components/ha-alert";
import "../../../components/ha-card";
import "../../../components/ha-expansion-panel";
import "../../../components/ha-select";
import type {
  HaSelect,
  HaSelectOption,
  HaSelectSelectEvent,
} from "../../../components/ha-select";
import "../../../components/ha-svg-icon";
import "../../../components/input/ha-input";
import type { HaInput } from "../../../components/input/ha-input";
import "../../../components/item/ha-list-item-base";
import "../../../components/list/ha-list-base";
import type {
  WakeWordArbitrationMode,
  WakeWordArbitrationSettings,
} from "../../../data/assist_pipeline";
import {
  getWakeWordArbitration,
  setWakeWordArbitration,
} from "../../../data/assist_pipeline";
import {
  apiContext,
  areasContext,
  devicesContext,
  entitiesContext,
  floorsContext,
} from "../../../data/context";
import { showAlertDialog } from "../../../dialogs/generic/show-dialog-box";
import type { HomeAssistant, HomeAssistantApi } from "../../../types";

const DEFAULT_MODE = "default";

const MAX_WINDOW_MS = 2000;

const MAX_OFFSET_DB = 30;

interface Satellite {
  entityId: string;
  name: string;
  floorId?: string;
}

@customElement("assist-wake-word-pref")
export class AssistWakeWordPref extends LitElement {
  @state() private _settings?: WakeWordArbitrationSettings;

  @state() @consumeLocalize() private _localize!: LocalizeFunc;

  @state()
  @consume({ context: entitiesContext, subscribe: true })
  private _entities?: HomeAssistant["entities"];

  @state()
  @consume({ context: devicesContext, subscribe: true })
  private _devices?: HomeAssistant["devices"];

  @state()
  @consume({ context: areasContext, subscribe: true })
  private _areas?: HomeAssistant["areas"];

  @state()
  @consume({ context: floorsContext, subscribe: true })
  private _floors?: HomeAssistant["floors"];

  @consume({ context: apiContext, subscribe: true })
  private _api!: HomeAssistantApi;

  private _getSatellites = memoizeOne(
    (
      entities?: HomeAssistant["entities"],
      devices?: HomeAssistant["devices"],
      areas?: HomeAssistant["areas"]
    ): Satellite[] =>
      Object.values(entities ?? {})
        .filter(
          (entry) =>
            computeDomain(entry.entity_id) === "assist_satellite" &&
            !entry.hidden
        )
        .map((entry) => {
          const device = entry.device_id
            ? devices?.[entry.device_id]
            : undefined;
          const areaId = entry.area_id ?? device?.area_id;
          return {
            entityId: entry.entity_id,
            name:
              (device && computeDeviceName(device)) ||
              computeEntityEntryName(entry) ||
              entry.entity_id,
            floorId: (areaId && areas?.[areaId]?.floor_id) || undefined,
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name))
  );

  private _getModeOptions = memoizeOne(
    (
      localize: LocalizeFunc,
      settings: WakeWordArbitrationSettings
    ): HaSelectOption[] => {
      // A mode set through the API stays selectable while it is in use
      const modes: WakeWordArbitrationMode[] = ["first", "loudest"];
      for (const mode of [
        settings.mode,
        ...Object.values(settings.floor_modes),
      ]) {
        if (!modes.includes(mode)) {
          modes.push(mode);
        }
      }
      return modes.map((mode) => ({
        value: mode,
        label: localize(
          `ui.panel.config.voice_assistants.assistants.wake_word_arbitration.modes.${mode}`
        ),
      }));
    }
  );

  protected firstUpdated(changedProps: PropertyValues<this>) {
    super.firstUpdated(changedProps);

    // Home Assistant Core without wake word arbitration rejects the command,
    // and the card stays hidden
    getWakeWordArbitration(this._api.callWS).then(
      (settings) => {
        this._settings = settings;
      },
      () => undefined
    );
  }

  protected willUpdate() {
    // Picking between devices needs at least two of them
    this.hidden =
      !this._settings ||
      this._getSatellites(this._entities, this._devices, this._areas).length <
        2;
  }

  protected render() {
    if (!this._settings || this.hidden) {
      return nothing;
    }

    const settings = this._settings;
    const satellites = this._getSatellites(
      this._entities,
      this._devices,
      this._areas
    );
    const modeOptions = this._getModeOptions(this._localize, settings);
    const floors = Object.values(this._floors ?? {}).filter(
      (floor) =>
        floor.floor_id in settings.floor_modes ||
        satellites.some((satellite) => satellite.floorId === floor.floor_id)
    );
    const floorModes = floors.map(
      (floor) => settings.floor_modes[floor.floor_id] ?? settings.mode
    );
    const mixedModes = floorModes.some((mode) => mode !== floorModes[0]);
    const comparesLevels =
      settings.mode !== "first" || floorModes.some((mode) => mode !== "first");

    return html`
      <ha-card outlined>
        <h1 class="card-header">
          <ha-svg-icon
            .path=${mdiAccountVoice}
            class="header-icon"
          ></ha-svg-icon>
          ${this._localize(
            "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.title"
          )}
        </h1>
        <div class="card-content">
          <p>
            ${this._localize(
              "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.description"
            )}
          </p>
          <ha-list-base>
            <ha-list-item-base wrap-headline wrap-supporting-text>
              <span slot="headline">
                ${this._localize(
                  "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.default_mode"
                )}
              </span>
              ${
                floors.length
                  ? html`<span slot="supporting-text">
                      ${this._localize(
                        "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.default_mode_description"
                      )}
                    </span>`
                  : nothing
              }
              <ha-select
                slot="end"
                .value=${settings.mode}
                .options=${modeOptions}
                @selected=${this._modeChanged}
              ></ha-select>
            </ha-list-item-base>
            ${floors.map(
              (floor) => html`
                <ha-list-item-base wrap-headline wrap-supporting-text>
                  <span slot="headline">${floor.name}</span>
                  <span slot="supporting-text">
                    ${satellites
                      .filter(
                        (satellite) => satellite.floorId === floor.floor_id
                      )
                      .map((satellite) => satellite.name)
                      .join(", ")}
                  </span>
                  <ha-select
                    slot="end"
                    data-floor-id=${floor.floor_id}
                    .value=${settings.floor_modes[floor.floor_id] ?? DEFAULT_MODE}
                    .options=${[
                      {
                        value: DEFAULT_MODE,
                        label: this._localize(
                          "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.modes.default"
                        ),
                      },
                      ...modeOptions,
                    ]}
                    @selected=${this._floorModeChanged}
                  ></ha-select>
                </ha-list-item-base>
              `
            )}
          </ha-list-base>
          ${
            mixedModes
              ? html`<ha-alert alert-type="info">
                  ${this._localize(
                    "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.mixed_modes"
                  )}
                </ha-alert>`
              : nothing
          }
          ${
            comparesLevels
              ? html`<ha-expansion-panel
                  outlined
                  .header=${this._localize(
                    "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.advanced"
                  )}
                >
                  <ha-list-base>
                    <ha-list-item-base wrap-headline wrap-supporting-text>
                      <span slot="headline">
                        ${this._localize(
                          "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.window"
                        )}
                      </span>
                      <span slot="supporting-text">
                        ${this._localize(
                          "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.window_description"
                        )}
                      </span>
                      <ha-input
                        slot="end"
                        type="number"
                        min="0"
                        .max=${MAX_WINDOW_MS.toString()}
                        step="50"
                        .value=${settings.window_ms.toString()}
                        @change=${this._windowChanged}
                      >
                        <span slot="end">ms</span>
                      </ha-input>
                    </ha-list-item-base>
                    <ha-list-item-base wrap-headline wrap-supporting-text>
                      <span slot="headline">
                        ${this._localize(
                          "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.offsets"
                        )}
                      </span>
                      <span slot="supporting-text">
                        ${this._localize(
                          "ui.panel.config.voice_assistants.assistants.wake_word_arbitration.offsets_description"
                        )}
                      </span>
                    </ha-list-item-base>
                    ${satellites.map(
                      (satellite) => html`
                        <ha-list-item-base wrap-headline class="offset">
                          <span slot="headline">${satellite.name}</span>
                          <ha-input
                            slot="end"
                            type="number"
                            .min=${(-MAX_OFFSET_DB).toString()}
                            .max=${MAX_OFFSET_DB.toString()}
                            step="1"
                            data-entity-id=${satellite.entityId}
                            .value=${(
                              settings.satellite_offsets_db[
                                satellite.entityId
                              ] ?? 0
                            ).toString()}
                            @change=${this._offsetChanged}
                          >
                            <span slot="end">dB</span>
                          </ha-input>
                        </ha-list-item-base>
                      `
                    )}
                  </ha-list-base>
                </ha-expansion-panel>`
              : nothing
          }
        </div>
      </ha-card>
    `;
  }

  private _modeChanged(ev: HaSelectSelectEvent<WakeWordArbitrationMode>) {
    this._save({ mode: ev.detail.value });
  }

  private _floorModeChanged(
    ev: HaSelectSelectEvent<WakeWordArbitrationMode | typeof DEFAULT_MODE>
  ) {
    const floorId = (ev.currentTarget as HaSelect).dataset.floorId!;
    const { [floorId]: _previous, ...floorModes } = this._settings!.floor_modes;
    if (ev.detail.value !== DEFAULT_MODE) {
      floorModes[floorId] = ev.detail.value;
    }
    this._save({ floor_modes: floorModes });
  }

  private _windowChanged(ev: Event) {
    const input = ev.currentTarget as HaInput;
    const value = Math.round(Number(input.value));
    if (!input.value || isNaN(value) || value < 0 || value > MAX_WINDOW_MS) {
      input.value = this._settings!.window_ms.toString();
      return;
    }
    this._save({ window_ms: value });
  }

  private _offsetChanged(ev: Event) {
    const input = ev.currentTarget as HaInput;
    const entityId = input.dataset.entityId!;
    const value = Number(input.value);
    const { [entityId]: previous = 0, ...offsets } =
      this._settings!.satellite_offsets_db;
    if (!input.value || isNaN(value) || Math.abs(value) > MAX_OFFSET_DB) {
      input.value = previous.toString();
      return;
    }
    if (value !== 0) {
      offsets[entityId] = value;
    }
    this._save({ satellite_offsets_db: offsets });
  }

  private async _save(changes: Partial<WakeWordArbitrationSettings>) {
    const previous = this._settings!;
    // Show the change at once, and take it back if it can't be saved
    this._settings = { ...previous, ...changes };
    try {
      this._settings = await setWakeWordArbitration(this._api.callWS, changes);
    } catch (err: any) {
      this._settings = previous;
      showAlertDialog(this, { text: err.message });
    }
  }

  static styles = css`
    :host([hidden]) {
      display: none !important;
    }
    .card-header {
      display: flex;
      align-items: center;
    }
    .header-icon {
      height: 28px;
      margin-right: 16px;
      margin-inline-end: 16px;
      margin-inline-start: initial;
    }
    p {
      margin-top: 0;
      color: var(--secondary-text-color);
    }
    ha-list-base {
      --ha-row-item-padding-inline: 0;
    }
    ha-select {
      min-width: 210px;
    }
    ha-input {
      width: 120px;
    }
    @media all and (max-width: 450px) {
      ha-select {
        min-width: 160px;
        width: 160px;
      }
    }
    ha-alert {
      display: block;
      margin-bottom: var(--ha-space-4);
    }
    ha-expansion-panel {
      margin-top: var(--ha-space-2);
    }
  `;
}

declare global {
  interface HTMLElementTagNameMap {
    "assist-wake-word-pref": AssistWakeWordPref;
  }
}
