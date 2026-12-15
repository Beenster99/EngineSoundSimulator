// Engine Simulator in the browser: a small C API over game_audio::EngineSession
// for the sound bench's Web Worker. One engine at a time.
#include "game_audio/engine_session.h"
#include "engine_noise_sound.h"

#include <emscripten/emscripten.h>
#include <fstream>
#include <sstream>
#include <memory>
#include <string>
#include <vector>

namespace {
    std::unique_ptr<game_audio::EngineSession> session;
    std::string lastError, infoJson;
    std::vector<float> audio;
}

extern "C" {

// Loads the engine script at `path` (the worker writes it to the virtual disk).
// Returns 1 on success; es_error() says why not.
EMSCRIPTEN_KEEPALIVE int es_load(const char *path, double simFrequency, double starterRpm, double starterTorque, int listener) {
    session.reset();
    {
        std::ifstream in(path, std::ios::binary);
        std::stringstream text; text << in.rdbuf();
        EngineNoiseSound::tuning = EngineNoiseSound::Tuning();
        EngineNoiseSound::tuneFromScript(text.str());
    }
    game_audio::SessionConfig c;
    c.scriptPath = path;
    c.searchPaths = { "/es/" };
    c.simulationFrequency = simFrequency;
    c.starterRpm = starterRpm;
    c.starterTorqueScale = starterTorque > 0 ? starterTorque : 1.0;
    c.listenerPosition = listener;
    lastError.clear();
    session = game_audio::EngineSession::create(c, &lastError);
    if (!session) return 0;
    const auto &i = session->info();
    std::ostringstream j;
    j << "{\"name\":\"" << i.name << "\",\"cylinders\":" << i.cylinderCount
      << ",\"litres\":" << i.displacementLiters << ",\"redline\":" << i.redlineRpm
      << ",\"starterRpm\":" << i.starterRpm << ",\"simFrequency\":" << i.simulationFrequency
      << ",\"gears\":" << session->gearCount() << "}";
    infoJson = j.str();
    return 1;
}

EMSCRIPTEN_KEEPALIVE const char *es_error() { return lastError.c_str(); }
EMSCRIPTEN_KEEPALIVE const char *es_info() { return infoJson.c_str(); }

EMSCRIPTEN_KEEPALIVE void es_throttle(double t) { if (session) session->setThrottle(t); }
EMSCRIPTEN_KEEPALIVE void es_ignition(int on) { if (session) session->setIgnition(on != 0); }
EMSCRIPTEN_KEEPALIVE void es_starter(int on) { if (session) session->setStarter(on != 0); }
EMSCRIPTEN_KEEPALIVE void es_starter_motor(double rpm, double torque) { if (session) session->setStarterMotor(rpm, torque); }
EMSCRIPTEN_KEEPALIVE void es_dyno(double rpm) { if (!session) return; if (rpm > 0) session->setDynoHold(rpm); else session->releaseDyno(); }

// Runs `seconds` of simulation; the audio (44.1 kHz mono) is then at
// es_audio(), es_audio_length() samples long.
EMSCRIPTEN_KEEPALIVE int es_advance(double seconds) {
    audio.clear();
    if (!session) return 0;
    session->advance(seconds, &audio, nullptr);
    return session->unstable() ? -1 : 1;
}
EMSCRIPTEN_KEEPALIVE float *es_audio() { return audio.data(); }
EMSCRIPTEN_KEEPALIVE int es_audio_length() { return (int)audio.size(); }
EMSCRIPTEN_KEEPALIVE double es_rpm() { return session ? session->rpm() : 0; }
EMSCRIPTEN_KEEPALIVE double es_throttle_applied() { return session ? session->appliedThrottle() : 0; }

}
