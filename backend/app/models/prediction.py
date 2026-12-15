from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Prediction(BaseModel):
    model_config = ConfigDict(from_attributes=True, populate_by_name=True)

    match_id: int
    win_prob_home: float = Field(..., ge=0, le=1)
    win_prob_away: float = Field(..., ge=0, le=1)
    draw_prob: float = Field(..., ge=0, le=1)
    underdog_insight: str | None = None
    external_match_id: int | None = None
    model_version: str | None = None

    @model_validator(mode="after")
    def validate_probability_total(self) -> "Prediction":
        total = self.win_prob_home + self.win_prob_away + self.draw_prob

        if not 0.99 <= total <= 1.01:
            raise ValueError("Prediction probabilities must sum to approximately 1.0")

        return self


MatchType = Literal["friendly", "qualifier", "tournament", "world_cup"]


class PredictionComputeRequest(BaseModel):
    home_team: str = Field(..., min_length=1, max_length=80)
    away_team: str = Field(..., min_length=1, max_length=80)
    neutral: bool = False
    match_type: MatchType = "friendly"
    # Kick-off of the real fixture, if any. For a match already played, the model
    # uses only data from before it, so the result cannot leak into the forecast.
    kickoff_utc: datetime | None = None


class PredictionComputeResponse(BaseModel):
    home_team: str
    away_team: str
    win_prob_home: float
    win_prob_away: float
    draw_prob: float
    underdog_insight: str | None = None
    neutral: bool = False
    match_type: str | None = None
    as_of: str | None = None
    factors: dict | None = None
    model: dict | None = None


class PredictionSaveRequest(BaseModel):
    """Save a prediction. Probabilities are recomputed on the server with the
    current model, so a client cannot store numbers the model never produced.
    The probability fields are accepted for backward compatibility and ignored."""

    home_team: str = Field(..., min_length=1, max_length=80)
    away_team: str = Field(..., min_length=1, max_length=80)
    neutral: bool = False
    match_type: MatchType = "friendly"
    # Kick-off of the real fixture, if any. For a match already played, the model
    # uses only data from before it, so the result cannot leak into the forecast.
    kickoff_utc: datetime | None = None
    # football-data.org match id when the prediction is for a real fixture; enables grading.
    external_match_id: int | None = Field(default=None, ge=1)
    win_prob_home: float | None = Field(default=None, ge=0, le=1)
    win_prob_away: float | None = Field(default=None, ge=0, le=1)
    draw_prob: float | None = Field(default=None, ge=0, le=1)
    underdog_insight: str | None = None


class WhatIfOverrides(BaseModel):
    """Inputs to change for a hypothetical scenario (see app/ml/what_if.py)."""

    model_config = ConfigDict(extra="forbid")

    venue: Literal["home", "neutral", "away"] | None = None
    match_type: MatchType | None = None
    form_date: date | None = None
    form_year_earlier: Literal["home", "away"] | None = None
    elo_shift_home: int = Field(default=0, ge=-100, le=100, multiple_of=25)
    elo_shift_away: int = Field(default=0, ge=-100, le=100, multiple_of=25)

    @model_validator(mode="after")
    def one_form_change(self) -> "WhatIfOverrides":
        if self.form_date and self.form_year_earlier:
            raise ValueError("Use either form from a date or one side's form a year earlier, not both.")
        return self


class WhatIfRequest(PredictionComputeRequest):
    """The real prediction's inputs plus the changes to try. Never saved."""

    model_config = ConfigDict(extra="forbid")

    overrides: WhatIfOverrides
