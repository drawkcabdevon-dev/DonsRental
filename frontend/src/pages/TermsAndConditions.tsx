const TermsAndConditions = () => {
  return (
    <div style={{ maxWidth: '800px', margin: '0 auto', padding: 'var(--space-8) var(--space-4)', fontFamily: 'var(--font-family-base)' }}>
      <div style={{ display: 'inline-block', backgroundColor: '#0a0a0a', padding: '12px 20px', marginBottom: 'var(--space-4)' }}><img src="/dons-rental-logo.png" alt="Don's Rental" style={{ height: 56, width: 'auto', display: 'block' }} /></div>
      <h1 style={{ fontSize: 'var(--font-size-3xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-6)', color: '#1a1a1a' }}>
        Terms & Conditions
      </h1>
      <p style={{ color: '#666', marginBottom: 'var(--space-6)' }}>Last updated: 16 December 2026</p>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>1. Rental Agreement</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          By booking a vehicle through Don's Rental ("we," "us," or "our"), you ("the Renter") agree to these Terms & Conditions. This agreement is between the Renter and Don's Rental, located in Barbados. A confirmed booking constitutes a binding rental agreement subject to these terms.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>2. Vehicle Condition & Liability</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          The Renter agrees to receive the vehicle in good working condition and return it in the same condition, subject to reasonable wear and tear. The Renter is responsible for all damage caused during the rental period, including but not limited to:
        </p>
        <ul style={{ lineHeight: '1.7', color: '#333', paddingLeft: 'var(--space-6)', marginTop: 'var(--space-3)' }}>
          <li>Body damage, dents, scratches, and paint damage</li>
          <li>Interior damage, stains, and tears</li>
          <li>Mechanical damage caused by misuse or negligence</li>
          <li>Tire damage, including punctures and blowouts</li>
          <li>Windshield and window damage</li>
          <li>Loss or damage to keys, radio, or accessories</li>
        </ul>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>3. Insurance</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          Basic insurance coverage is included in the rental rate. The Renter may be liable for an excess/deductible in the event of damage or theft. Additional insurance options may be available at the time of pickup. The Renter is responsible for any damage exceeding the coverage limit.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>4. Cancellation & Refund Policy</h2>
        <ul style={{ lineHeight: '1.7', color: '#333', paddingLeft: 'var(--space-6)' }}>
          <li><strong>Free cancellation:</strong> Up to 24 hours before pickup — full refund</li>
          <li><strong>Late cancellation:</strong> Less than 24 hours before pickup — 50% charge</li>
          <li><strong>No-show:</strong> Full rental charge applies</li>
          <li><strong>Early return:</strong> No refund for unused days</li>
        </ul>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>5. Payment Terms</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          Payment is due at the time of vehicle pickup. We accept cash and card payments. A valid credit or debit card must be presented for the security deposit. The deposit is released upon return of the vehicle in satisfactory condition. All rates are in Barbados Dollars (Bds$) and are inclusive of applicable taxes unless otherwise stated.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>6. Traffic Violations & Fines</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          The Renter is solely responsible for all traffic violations, parking tickets, and fines incurred during the rental period. These are payable by the Renter, plus an administrative fee. No card is kept on file from online booking; payment details are handled at pick-up. Don's Rental reserves the right to forward unpaid violations to collections.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>7. Age Requirements</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          The Renter and every named driver must be at least 21 years of age and hold a valid driver's licence for a minimum of one year. Drivers under 25 may be subject to a young driver surcharge; if it applies to your booking, the amount will be confirmed before pick-up. Only named drivers may drive the vehicle.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>8. Prohibited Use</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>The vehicle shall not be used for:</p>
        <ul style={{ lineHeight: '1.7', color: '#333', paddingLeft: 'var(--space-6)', marginTop: 'var(--space-3)' }}>
          <li>Any illegal purpose</li>
          <li>Racing, speed testing, or off-road driving</li>
          <li>Towing or pushing other vehicles</li>
          <li>Driving under the influence of alcohol or drugs</li>
          <li>Transport of hazardous materials</li>
          <li>Use outside of Barbados without prior written approval</li>
          <li>Subleasing or allowing unlicensed drivers to operate the vehicle</li>
        </ul>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>9. Breakdown & Roadside Assistance</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          In the event of a breakdown, the Renter should contact Don's Rental immediately at +1 (246) 268-2842. Roadside assistance is included for mechanical failures. The Renter is responsible for costs arising from misuse, including flat tires, dead batteries from leaving lights on, and locked-out situations.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>10. Pickup, Return, Fuel & Mileage</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>Airport pickup is offered; any other pickup or drop-off location must be confirmed with Don's Rental before pickup. Rental days are counted in 24-hour periods from the pickup time, with no grace period unless agreed in writing. Please return the vehicle at the agreed time and tell us immediately if you will be late; additional rental time may be charged. Fuel and mileage arrangements will be confirmed at booking/pickup and recorded with the vehicle handover.</p>
      </section>
      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>11. Governing Law</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          This agreement is governed by the laws of Barbados. Any disputes shall be resolved in the courts of Barbados.
        </p>
      </section>

      <section style={{ marginBottom: 'var(--space-8)' }}>
        <h2 style={{ fontSize: 'var(--font-size-xl)', fontWeight: 'var(--font-weight-bold)', marginBottom: 'var(--space-3)', color: '#1a1a1a' }}>12. Contact</h2>
        <p style={{ lineHeight: '1.7', color: '#333' }}>
          For questions about these terms, contact us at:<br />
          Email: bookings@onlineverywhere.com<br />
          Phone: +1 (246) 268-2842
        </p>
      </section>
    </div>
  );
};

export default TermsAndConditions;
