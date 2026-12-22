/* The directive below is a bundler annotation; oxlint sees it as an unused expression outside a module prologue. */
/* oxlint-disable no-unused-expressions */
import React from 'react';
import {CarburetorProvider, CarburetorScope} from '@react-carburetor/core';
// #region doc
'use client';

export class Stores extends React.Component<{children: React.ReactNode}> {
    private readonly scope = new CarburetorScope();

    render() {
        return <CarburetorProvider scope={this.scope}>{this.props.children}</CarburetorProvider>;
    }
}
// #endregion doc
