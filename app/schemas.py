from typing import Annotated

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, EmailStr, Field

from app.normalize import normalize_allergens, normalize_city, normalize_diet

Diet = Annotated[str, AfterValidator(normalize_diet), Field(examples=["veg"])]
City = Annotated[str, AfterValidator(normalize_city), Field(examples=["Pune"])]
Allergens = Annotated[
    list[Annotated[str, Field(max_length=40)]],
    BeforeValidator(lambda v: [] if v is None else v),
    AfterValidator(normalize_allergens),
    Field(max_length=30, examples=[["peanut"]]),
]
Budget = Annotated[int, Field(gt=0, le=1_000_000, description="Default budget per order, in rupees")]
Address = Annotated[str, Field(min_length=1, max_length=300)]
Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]


class EvalProfile(BaseModel):
    diet: Diet
    allergens: Allergens = []
    city: City
    budget: Budget | None = None


class SignupRequest(EvalProfile):
    name: str = Field(min_length=1, max_length=100)
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    address: Address | None = None


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(max_length=128)


class TokenResponse(BaseModel):
    token: str


class ProfileResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    diet: str
    allergens: list[str]
    city: str
    address: str
    lat: float
    lng: float
    budget: int | None


class ProfileUpdate(BaseModel):
    """Only the fields that are sent change. Send budget as null to clear it."""

    diet: Diet | None = None
    allergens: Allergens | None = None
    city: City | None = None
    address: Address | None = None
    lat: Latitude | None = None
    lng: Longitude | None = None
    budget: Budget | None = None
