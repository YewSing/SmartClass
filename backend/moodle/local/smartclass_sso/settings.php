<?php
defined('MOODLE_INTERNAL') || die();

if ($hassiteconfig) {
    $settings = new admin_settingpage(
        'local_smartclass_sso',
        get_string('pluginname', 'local_smartclass_sso')
    );
    $ADMIN->add('localplugins', $settings);
    $settings->add(new admin_setting_configpasswordunmask(
        'local_smartclass_sso/secret',
        get_string('ssosecret', 'local_smartclass_sso'),
        get_string('ssosecret_desc', 'local_smartclass_sso'),
        ''
    ));
}
