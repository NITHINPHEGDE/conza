import { authAPI } from './authAPI';

export const hasPlacesKey = true;

const newSessionToken = () => String(Date.now());

export const placesAPI = {
  newSessionToken,

  // Mappls autosuggest via backend proxy
  autocomplete: async (input, sessionToken, bias) => {
    try {
      const data = await authAPI.searchPlaces(
        input,
        bias ? bias.latitude : null,
        bias ? bias.longitude : null
      );
      return (data.places || []).map((p) => ({
        placeId:       p.placeId,
        description:   [p.name, p.address].filter(Boolean).join(', '),
        mainText:      p.name,
        secondaryText: p.address,
        latitude:      p.latitude,
        longitude:     p.longitude,
      }));
    } catch (err) {
      throw new Error(err?.response?.data?.message || err?.message || 'Could not search places.');
    }
  },

  // Coordinates come from autosuggest; structured fields from existing reverse-geocode
  details: async (prediction) => {
    const lat = prediction?.latitude;
    const lng = prediction?.longitude;
    if (lat == null || lng == null) {
      throw new Error('This place has no coordinates. Please try another result.');
    }

    let a = {};
    try {
      const data = await authAPI.reverseGeocode(lat, lng);
      if (data.success && data.address) a = data.address;
    } catch (_) {
      // fall back to the suggestion text below
    }

    return {
      latitude: lat,
      longitude: lng,
      formattedAddress: prediction.description || a.fullAddress || '',
      name: prediction.mainText || '',
      houseNo: a.houseNumber || '',
      street: a.street || '',
      area: a.area || prediction.mainText || '',
      city: a.city || a.district || '',
      district: a.district || '',
      state: a.state || '',
      pincode: a.pincode || '',
    };
  },
};
